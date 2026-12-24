"""Evaluate rendered frames against labels known before vision runs."""
import argparse
import csv
import json
import platform
import time
from pathlib import Path
import cv2
import numpy as np
from retrosense.synthetic import DURATION, FPS, defaults, ground_truth, render
from retrosense.vision import NeedleDetector


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--fps",type=int,default=10)
    parser.add_argument("--output",default="data/benchmark.json")
    parser.add_argument("--video",action="store_true",help="Evaluate the generated MJPEG fixture against its label CSV.")
    args=parser.parse_args()
    if not 1<=args.fps<=FPS:
        parser.error(f"--fps must be between 1 and {FPS}")
    gauges=defaults()
    detectors=[NeedleDetector() for _ in gauges]
    results={c.id:{"frames":0,"accepted":0,"errors":[],"degraded":0,"degraded_rejected":0,"clean_rejected":0} for c in gauges}
    processed=0.
    total_start=time.perf_counter()
    count=0
    for t,frame,labels in samples(args.fps,args.video):
        count+=1
        start=time.perf_counter()
        for index,(cal,detector) in enumerate(zip(gauges,detectors)):
            detection=detector.read(frame,cal,t)
            row=results[cal.id]
            row["frames"]+=1
            degraded=index==0 and 18<=t<24
            row["degraded"]+=int(degraded)
            if detection.value is None:
                row["degraded_rejected" if degraded else "clean_rejected"]+=1
            else:
                row["accepted"]+=1
                row["errors"].append(abs(detection.value-labels[index])/(cal.maximum-cal.minimum)*100)
        processed+=time.perf_counter()-start
    wall=time.perf_counter()-total_start
    for row in results.values():
        errors=row.pop("errors")
        row["mean_abs_full_scale_pct"]=round(float(np.mean(errors)),4) if errors else None
        row["max_abs_full_scale_pct"]=round(float(np.max(errors)),4) if errors else None
        row["p95_abs_full_scale_pct"]=round(float(np.percentile(errors,95)),4) if errors else None
        row["rejected_pct"]=round((1-row["accepted"]/row["frames"])*100,2)
    output=dict(source="prerecorded synthetic video" if args.video else "synthetic",conditions="Normal ramp, hold, blur, obstruction, double needle, recovery, cooldown.",
        hardware=platform.processor(),cpu=platform.machine(),platform=platform.platform(),opencv=cv2.__version__,
        sample_fps=args.fps,input_frames=count,vision_processed_fps=round(count/processed,2),
        input_plus_vision_fps=round(count/wall,2),gauges=results)
    path=Path(args.output)
    path.parent.mkdir(parents=True,exist_ok=True)
    path.write_text(json.dumps(output,indent=2),encoding="utf-8")
    print(json.dumps(output,indent=2))


def samples(sample_fps, video):
    if not video:
        for i in range(DURATION*sample_fps):
            t=i/sample_fps
            yield t,render(t),ground_truth(t)
        return
    capture=cv2.VideoCapture("fixtures/synthetic.avi")
    if not capture.isOpened():
        raise RuntimeError("Generate fixtures/synthetic.avi first.")
    try:
        with Path("fixtures/synthetic-labels.csv").open(encoding="utf-8") as stream:
            labels=csv.DictReader(stream)
            for row in labels:
                ok,frame=capture.read()
                if not ok:
                    raise RuntimeError("Video ended before its reference labels.")
                if int(row["frame"])%max(1,round(FPS/sample_fps))==0:
                    yield float(row["seconds"]),frame,(float(row["pressure_bar"]),float(row["temperature_c"]))
    finally:
        capture.release()


if __name__=="__main__":
    main()
