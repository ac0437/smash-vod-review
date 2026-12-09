import cv2, numpy as np
P1=(305,598,480,672)   # x0,y0,x1,y1
P2=(840,598,975,672)
K3=np.ones((3,3),np.uint8)
def digit_components(img, min_frac=0.55):
    """Fill-colored blobs that are bounded by the HUD's black outline. Returns list of (x,y,w,h,area,glyph)"""
    hsv=cv2.cvtColor(img,cv2.COLOR_BGR2HSV)
    h,s,v=[hsv[:,:,i].astype(int) for i in range(3)]
    white=(s<90)&(v>215)
    warm=((h<40)|(h>160))&(s>=90)&(v>140)
    fill=(white|warm).astype(np.uint8)
    dark=cv2.dilate((v<70).astype(np.uint8),K3)
    n,lab,st,_=cv2.connectedComponentsWithStats(fill,connectivity=8)
    out=[]
    for i in range(1,n):
        x,y,w,hh,a=st[i]
        if a<12 or hh<5 or hh>56 or w>50: continue
        comp=(lab==i).astype(np.uint8)
        ring=cv2.dilate(comp,K3)-comp
        frac=(ring&dark).sum()/max(1,ring.sum())
        if frac<min_frac: continue
        out.append((x,y,w,hh,a,comp[y:y+hh,x:x+w]))
    return out
def region(f,box):
    x0,y0,x1,y1=box; return f[y0:y1,x0:x1]
