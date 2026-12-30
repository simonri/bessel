"""Makes a sender's HTML safe to show. The page shows it in a frame without scripts as well; each is enough on its own."""

import re

import nh3

_TAGS = (nh3.ALLOWED_TAGS | {"style", "font", "center", "u", "s", "big", "tfoot", "address", "main", "section"}) - {"area", "map"}
_COMMON = {"style", "class", "id", "align", "valign", "width", "height", "bgcolor", "background", "color", "dir", "lang", "border"}
_ATTRIBUTES = {
  "*": _COMMON,
  "a": {"href", "title", "name"},
  "img": {"src", "alt", "title"},
  "font": {"face", "size"},
  "table": {"cellpadding", "cellspacing", "role"},
  "td": {"colspan", "rowspan", "nowrap"},
  "th": {"colspan", "rowspan", "nowrap", "scope"},
  # How a quote of the mail that is answered is told from any other.
  "blockquote": {"type"},
  "ol": {"start", "type"},
  "li": {"value"},
}
_SCHEMES = {"http", "https", "mailto", "tel", "cid", "data"}
_BODY = re.compile(r"""<body\b((?:"[^"]*"|'[^']*'|[^>"'])*)>""", re.IGNORECASE)
_BODY_COLOUR = re.compile(r"""\bbgcolor\s*=\s*["']?(#?\w+)""", re.IGNORECASE)
_REMOTE = re.compile(r"""<img[^>]+src=["']?\s*(?:https?:)?//|\sbackground=["']?\s*(?:https?:)?//|url\(\s*["']?\s*(?:https?:)?//|@import""", re.IGNORECASE)


def _only_safe_data(_tag: str, attribute: str, value: str) -> str | None:
  """A data: address is a picture or nothing: as a link it could open a page made to look like another."""
  if value.strip().lower().startswith("data:") and not (attribute == "src" and re.match(r"data:image/(png|jpe?g|gif|webp);", value.strip(), re.IGNORECASE)):
    return None
  return value


def _with_its_page(html: str) -> str:
  """A page's own colour and type are on its body, which can't be inside another page: a div carries them instead."""

  def opened(tag: re.Match[str]) -> str:
    colour = _BODY_COLOUR.search(tag[1])
    paper = f'<div style="background-color:{colour[1]}">' if colour else ""
    return f"{paper}<div{tag[1]}>"

  return re.sub(r"</body\s*>", "</div>", _BODY.sub(opened, html), flags=re.IGNORECASE)


def safe_html(html: str) -> str:
  return nh3.clean(
    _with_its_page(html),
    tags=_TAGS,
    clean_content_tags={"script", "title", "noscript", "iframe", "object", "svg", "math"},
    attributes=_ATTRIBUTES,
    attribute_filter=_only_safe_data,
    url_schemes=_SCHEMES,
    link_rel="noopener noreferrer",
  )


def has_remote_pictures(html: str) -> bool:
  return _REMOTE.search(html) is not None
