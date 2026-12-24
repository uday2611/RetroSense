import cv2
import numpy as np
from dataclasses import dataclass
from .models import Calibration


@dataclass
class Detection:
    value: float | None
    quality: float
    reason: str
    angle: float | None = None


class NeedleDetector:
    """Radial dark-line evidence within the scale, with full-circle ambiguity checks."""
    def __init__(self):
        self.last_value = None
        self.last_time = None
        self.smoothed = None

    def read(self, frame, cal: Calibration, now: float, smooth=True):
        height, width = frame.shape[:2]
        try:
            (cx, cy), _, _, radius = cal.geometry(width, height)
        except ValueError as exc:
            return Detection(None, 0, str(exc))
        x, y, w, h = cal.roi
        x0, y0 = int(x*width), int(y*height)
        crop = frame[y0:int((y+h)*height), x0:int((x+w)*width)]
        if crop.size == 0 or radius < 18:
            return Detection(None, 0, "Dial resolution too low")
        roi_gray = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)
        normalized = cv2.resize(roi_gray, (240, 240), interpolation=cv2.INTER_AREA)
        blur = cv2.Laplacian(normalized, cv2.CV_64F).var()
        if blur < 23:
            return Detection(None, .05, "Blur or obstructed dial")
        angles = np.arange(360, dtype=np.float32)
        radians = np.deg2rad(angles)[:, None]
        radii = np.linspace(radius*.24, radius*.80, 60, dtype=np.float32)[None, :]
        def sample(offset):
            a = radians+offset
            px = (cx-x0+np.cos(a)*radii).astype(np.float32)
            py = (cy-y0+np.sin(a)*radii).astype(np.float32)
            valid = (px>=0)&(py>=0)&(px<roi_gray.shape[1]-1)&(py<roi_gray.shape[0]-1)
            values = cv2.remap(roi_gray, px, py, cv2.INTER_LINEAR,
                               borderMode=cv2.BORDER_REPLICATE).astype(np.float32)
            return values, valid
        core, core_valid = sample(0)
        side_a, valid_a = sample(.085)
        side_b, valid_b = sample(-.085)
        sides = (side_a+side_b)/2
        contrast = np.where(core_valid&valid_a&valid_b, sides-core, 0)
        # A needle should be consistently darker than its adjacent dial surface along its length.
        evidence = np.mean(np.clip(contrast, 0, 120), axis=1)
        coverage = np.mean(contrast > 22, axis=1)
        scores = evidence * coverage
        best = int(np.argmax(scores))
        distance = np.minimum((angles-best)%360, (best-angles)%360)
        competing = float(np.max(scores[distance > 10]))
        strength = float(scores[best])
        quality = float(np.clip((strength/70)*min(1, (strength-competing)/max(strength, 1)*2), 0, 1))
        if strength < 15 or coverage[best] < .43:
            return Detection(None, quality, "Weak needle evidence")
        if competing > strength*.73:
            return Detection(None, quality, "Ambiguous needle candidates")
        if np.mean(core > 250) > .65:
            return Detection(None, quality, "Excessive glare")
        # Interpolate the angular peak to sub-degree precision.
        left, middle, right = (float(scores[(best+d)%360]) for d in (-1, 0, 1))
        denom = left-2*middle+right
        offset = float(np.clip(.5*(left-right)/denom, -.5, .5)) if denom < -1e-5 else 0
        needle = (best+offset)%360
        value = cal.value_at(needle, width, height)
        if value is None:
            return Detection(None, quality, "Needle outside calibrated sweep", needle)
        if self.last_time is not None and now-self.last_time < 2:
            max_jump = (cal.maximum-cal.minimum)*(.12+.28*max(0, now-self.last_time))
            if abs(value-self.last_value) > max_jump:
                return Detection(None, quality, "Implausible jump", needle)
        self.last_value, self.last_time = value, now
        self.smoothed = value if self.smoothed is None or not smooth else .65*value+.35*self.smoothed
        return Detection(round(self.smoothed, 3), quality, "Needle detected", needle)
