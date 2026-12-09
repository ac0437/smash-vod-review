import cv2,sys,pickle,numpy as np
sys.path.insert(0,'.')
from hud import *
out=[]
VIDEOS=sys.argv[1:]  # usage: python3 collect_dec.py video1.mp4 video2.mp4 ...
for tag,path in enumerate(VIDEOS):
    cap=cv2.VideoCapture(path); fi=0
    while True:
        ok,f=cap.read()
        if not ok: break
        if fi%4==0:
            for pi,(box,xd) in enumerate(((P1,130),(P2,90))):
                cs=digit_components(region(f,box))
                for c in cs:
                    if 13<=c[3]<=20 and abs(c[0]-xd)<=9 and c[2]<=16:
                        out.append((tag,fi,pi,c[5]))
        fi+=1
pickle.dump(out,open('dec_all.pkl','wb')); print(len(out))
