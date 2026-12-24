"""Generate the local sample video and its independent labels."""
import csv
from pathlib import Path
import cv2
from retrosense.synthetic import WIDTH,HEIGHT,FPS,DURATION,ground_truth,render

def main():
    directory=Path("fixtures")
    directory.mkdir(exist_ok=True)
    writer=cv2.VideoWriter(str(directory/"synthetic.avi"),cv2.VideoWriter_fourcc(*"MJPG"),FPS,(WIDTH,HEIGHT))
    if not writer.isOpened():
        raise RuntimeError("Could not open the local video writer")
    try:
        with (directory/"synthetic-labels.csv").open("w",newline="",encoding="utf-8") as stream:
            labels=csv.writer(stream)
            labels.writerow(["frame","seconds","pressure_bar","temperature_c","pressure_condition"])
            for i in range(FPS*DURATION):
                t=i/FPS
                writer.write(render(t))
                condition="blur" if 18<=t<20 else "obstruction" if 20<=t<22 else "ambiguity" if 22<=t<24 else "clear"
                labels.writerow([i,t,*ground_truth(t),condition])
    finally:
        writer.release()
    print("Wrote fixtures/synthetic.avi and fixtures/synthetic-labels.csv")

if __name__=="__main__":
    main()
