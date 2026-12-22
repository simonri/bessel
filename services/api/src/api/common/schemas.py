from datetime import datetime

from pydantic import UUID4, BaseModel, ConfigDict, Field


class Schema(BaseModel):
  # Responses always include fields that have defaults, so the spec marks them required there.
  model_config = ConfigDict(from_attributes=True, json_schema_serialization_defaults_required=True)


class RoundTripSchema(Schema):
  """A schema both sent and returned. Its fields with defaults stay optional in the spec, so requests and
  responses share one schema instead of splitting into `-Input` and `-Output` variants."""

  model_config = ConfigDict(json_schema_serialization_defaults_required=False)


class IDSchema(Schema):
  id: UUID4 = Field(..., description="The ID of the object.")

  model_config = ConfigDict(
    # IMPORTANT: this ensures FastAPI doesn't generate `-Input` for output schemas
    json_schema_mode_override="serialization",
  )


class TimestampedSchema(Schema):
  created_at: datetime = Field(description="Creation timestamp of the object.")
  modified_at: datetime | None = Field(description="Last modification timestamp of the object.")
