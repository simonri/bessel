from collections.abc import Iterator
from difflib import get_close_matches
from typing import Any

from mcp.server.mcpserver.exceptions import ToolError
from mcp.server.mcpserver.tools import Tool


def _unknown(value: Any, schema: dict[str, Any], defs: dict[str, Any], path: str) -> Iterator[str]:
  if "$ref" in schema:
    schema = defs[schema["$ref"].rsplit("/", 1)[-1]]
  if "anyOf" in schema:
    # What fits none of the alternatives is told as the one it is closest to.
    yield from min((list(_unknown(value, option, defs, path)) for option in schema["anyOf"] if _same_shape(value, option, defs)), key=len, default=[])
  elif isinstance(value, dict) and "properties" in schema:
    known = schema["properties"]
    for name, inner in value.items():
      if name in known:
        yield from _unknown(inner, known[name], defs, f"{path}.{name}" if path else name)
        continue
      close = get_close_matches(name, known, n=1, cutoff=0.5)
      where = f" in {path}" if path else ""
      hint = f" (did you mean '{close[0]}'?)" if close else ""
      yield f"'{name}'{where}{hint}. It takes: {', '.join(known) or 'nothing'}."
  elif isinstance(value, list) and "items" in schema:
    for index, item in enumerate(value):
      yield from _unknown(item, schema["items"], defs, f"{path}[{index}]")


def _same_shape(value: Any, schema: dict[str, Any], defs: dict[str, Any]) -> bool:
  if "$ref" in schema:
    schema = defs[schema["$ref"].rsplit("/", 1)[-1]]
  return ("properties" in schema and isinstance(value, dict)) or ("items" in schema and isinstance(value, list))


def refuse_unknown_arguments(tool: Tool, arguments: dict[str, Any]) -> None:
  """Pydantic drops names it doesn't know, so a misspelled argument would look as if it had been followed. The error
  names the right ones, for the assistant to try again."""
  # Lists and objects sent as JSON text are read the same way before the tool runs.
  parsed = tool.fn_metadata.pre_parse_json(arguments)
  unknown = list(_unknown(parsed, tool.parameters, tool.parameters.get("$defs", {}), ""))
  if unknown:
    raise ToolError(f"Error executing tool {tool.name}: Nothing was done. Unknown argument {' Unknown argument '.join(dict.fromkeys(unknown))}")
