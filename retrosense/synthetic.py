"""Deterministic, independently labeled demonstration frames."""
import math
import cv2
import numpy as np
from .models import Calibration

WIDTH, HEIGHT = 960, 480
FPS = 20
DURATION = 40
CENTERS = [(240, 240), (720, 240)]
RADIUS = 177


def tick(center, degrees, radius):
    radians = math.radians(degrees)
    return (round(center[0]+radius*math.cos(radians)), round(center[1]+radius*math.sin(radians)))


def defaults():
    gauges = []
    for index, (name, unit, maximum, warning, critical) in enumerate([
        ("Boiler pressure", "bar", 10, 7, 8.5),
        ("Cooling temperature", "°C", 100, 75, 90),
    ]):
        center = CENTERS[index]
        norm = lambda p: (p[0]/WIDTH, p[1]/HEIGHT)
        gauges.append(Calibration(
            id=("demo-pressure", "demo-temperature")[index], name=name, unit=unit,
            roi=(index*.5, 0, .5, 1), center=norm(center),
            minimum_tick=norm(tick(center, 135, RADIUS)),
            maximum_tick=norm(tick(center, 405, RADIUS)),
            minimum=0, maximum=maximum, warning=warning, critical=critical,
            hysteresis=maximum*.03, demo=True,
        ))
    return gauges


def ground_truth(seconds):
    t = seconds % DURATION
    # Rise through pressure limits, hold, then cool down. Second dial stays normal.
    fraction = np.interp(t, [0, 15, 25, 36, 40], [.30, .94, .94, .30, .30])
    return (float(fraction*10), float(45+12*math.sin(t/40*math.pi*2)))


def dial_base():
    frame = np.full((HEIGHT, WIDTH, 3), (32, 37, 39), np.uint8)
    for i, center in enumerate(CENTERS):
        cv2.circle(frame, center, 205, (13, 16, 17), -1, cv2.LINE_AA)
        cv2.circle(frame, center, 197, (119, 127, 126), -1, cv2.LINE_AA)
        cv2.circle(frame, center, 188, (235, 238, 235), -1, cv2.LINE_AA)
        cv2.ellipse(frame, center, (174, 174), 0, 135, 405, (180, 187, 183), 2, cv2.LINE_AA)
        if i == 0:
            cv2.ellipse(frame, center, (166, 166), 0, 324, 364, (32, 165, 213), 5, cv2.LINE_AA)
            cv2.ellipse(frame, center, (166, 166), 0, 365, 405, (65, 76, 215), 5, cv2.LINE_AA)
        for n in range(51):
            a = 135 + 270*n/50
            cv2.line(frame, tick(center, a, 177), tick(center, a, 156 if n%5 == 0 else 166),
                     (65, 69, 67), 2 if n%5 == 0 else 1, cv2.LINE_AA)
            if n%5 == 0:
                label = str(n//5*(1 if i==0 else 10))
                tx, ty = tick(center, a, 135)
                size, _ = cv2.getTextSize(label, cv2.FONT_HERSHEY_SIMPLEX, .55, 1)
                cv2.putText(frame, label, (tx-size[0]//2, ty+size[1]//2), cv2.FONT_HERSHEY_SIMPLEX,
                            .55, (85, 90, 87), 1, cv2.LINE_AA)
        cv2.putText(frame, "bar" if i==0 else "deg C", (center[0]-21, center[1]+68),
                    cv2.FONT_HERSHEY_SIMPLEX, .65, (90, 95, 91), 1, cv2.LINE_AA)
    return frame


BASE = dial_base()


def render(seconds, degradation=True):
    frame = BASE.copy()
    for i, value in enumerate(ground_truth(seconds)):
        center = CENTERS[i]
        a = 135+270*value/(10 if i==0 else 100)
        cv2.line(frame, tick(center, a+180, 25), tick(center, a, 149), (22, 27, 30), 6, cv2.LINE_AA)
        cv2.circle(frame, center, 13, (49, 56, 58), -1, cv2.LINE_AA)
        cv2.circle(frame, center, 5, (156, 163, 160), -1, cv2.LINE_AA)
    if degradation:
        t = seconds % DURATION
        if 18 <= t < 20:
            frame[:, :480] = cv2.GaussianBlur(frame[:, :480], (51, 51), 13)
        elif 20 <= t < 22:
            cv2.rectangle(frame, (35, 35), (445, 445), (210, 215, 215), -1)
        elif 22 <= t < 24:
            cv2.line(frame, CENTERS[0], tick(CENTERS[0], 225, 149), (22, 27, 30), 6, cv2.LINE_AA)
    return frame
