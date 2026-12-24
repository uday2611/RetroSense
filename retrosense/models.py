from typing import Literal
from math import atan2, degrees, hypot
from pydantic import BaseModel, ConfigDict, Field, model_validator

Point = tuple[float, float]
Mode = Literal["synthetic", "video", "camera"]


def angle(center: Point, point: Point) -> float:
    return degrees(atan2(point[1] - center[1], point[0] - center[0])) % 360


def progress(start: float, end: float, clockwise: bool) -> float:
    return ((end - start) if clockwise else (start - end)) % 360


class GaugeConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str = Field(pattern=r"^[a-zA-Z0-9_-]{1,64}$")
    name: str = Field(min_length=1, max_length=80)
    minimum: float = Field(allow_inf_nan=False)
    maximum: float = Field(allow_inf_nan=False)
    unit: str = Field(min_length=1, max_length=16)
    warning: float = Field(allow_inf_nan=False)
    critical: float = Field(allow_inf_nan=False)
    hysteresis: float = Field(default=0.3, ge=0, allow_inf_nan=False)
    cooldown: float = Field(default=30, ge=0, le=3600)
    demo: bool = False

    @model_validator(mode="after")
    def validate_scale(self):
        if max(abs(self.minimum), abs(self.maximum)) > 1e15 or self.maximum-self.minimum < 1e-12:
            raise ValueError("Unsupported gauge scale.")
        if not self.minimum < self.warning < self.critical <= self.maximum:
            raise ValueError("Require minimum < warning < critical <= maximum.")
        if self.hysteresis >= min(self.warning-self.minimum, self.critical-self.warning):
            raise ValueError("Hysteresis must be smaller than threshold spacing.")
        return self


class Calibration(GaugeConfig):
    roi: tuple[float, float, float, float] = (0, 0, 1, 1)
    center: Point
    minimum_tick: Point
    maximum_tick: Point
    clockwise: bool = True

    @model_validator(mode="after")
    def validate_geometry(self):
        x, y, w, h = self.roi
        if not (0 <= x < 1 and 0 <= y < 1 and w >= .05 and h >= .05 and x+w <= 1.000001 and y+h <= 1.000001):
            raise ValueError("Select a region at least 5% of the image.")
        for px, py in (self.center, self.minimum_tick, self.maximum_tick):
            if not (x <= px <= x+w and y <= py <= y+h):
                raise ValueError("All three points must lie in the region.")
        if min(hypot(p[0]-self.center[0], p[1]-self.center[1]) for p in (self.minimum_tick, self.maximum_tick)) < .015:
            raise ValueError("Ticks must be separated from the center.")
        if hypot(self.minimum_tick[0]-self.maximum_tick[0], self.minimum_tick[1]-self.maximum_tick[1]) < .015:
            raise ValueError("Ticks must be separated.")
        return self

    def geometry(self, width: int, height: int):
        center, lo, hi = [(p[0]*width, p[1]*height) for p in (self.center, self.minimum_tick, self.maximum_tick)]
        start = angle(center, lo)
        sweep = progress(start, angle(center, hi), self.clockwise)
        if not 10 <= sweep <= 350:
            raise ValueError("Select a sweep between 10° and 350°.")
        radius = min(hypot(lo[0]-center[0], lo[1]-center[1]), hypot(hi[0]-center[0], hi[1]-center[1]))
        return center, start, sweep, radius

    def value_at(self, needle_angle: float, width: int, height: int) -> float | None:
        _, start, sweep, _ = self.geometry(width, height)
        traveled = progress(start, needle_angle, self.clockwise)
        if traveled > 357:
            traveled = 0
        if traveled > sweep + 3:
            return None
        return self.minimum + min(traveled / sweep, 1) * (self.maximum-self.minimum)


class Reading(BaseModel):
    model_config = ConfigDict(extra="forbid")
    event_id: str = Field(min_length=1, max_length=100)
    gauge_id: str
    captured_at: float = Field(allow_inf_nan=False)
    source: Mode
    status: Literal["fresh", "unreadable", "offline"]
    value: float | None = Field(default=None, allow_inf_nan=False)
    quality: float = Field(ge=0, le=1, allow_inf_nan=False)
    reason: str = Field(max_length=200)
    processed_fps: float = Field(default=0, ge=0, allow_inf_nan=False)

    @model_validator(mode="after")
    def valid_value(self):
        if (self.status == "fresh") != (self.value is not None):
            raise ValueError("Only fresh readings carry a value.")
        return self
