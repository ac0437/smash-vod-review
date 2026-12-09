import cv2,sys,numpy as np,pickle,os
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from hud import *
dcen,dlab=pickle.load(open('dec_model2.pkl','rb'))
bcen,blab=pickle.load(open('big_model.pkl','rb'))
OVR={}
DT=14
SKIP=1



dl={c:(OVR.get(c) or v[0]) for c,v in dlab.items()}
bl={c:v[0] for c,v in blab.items()}
def nearest(g,cen,labels,size):
    v=cv2.resize(g*255,size,interpolation=cv2.INTER_AREA).flatten().astype(np.float32)/255
    d=((cen-v)**2).sum(axis=1); i=int(d.argmin()); return labels.get(i,'?'),float(d[i])
def read_player(img,xdec):
    comps=digit_components(img)
    bigs=sorted([c for c in comps if c[3]>=36 and c[2]<=40],key=lambda c:c[0])
    if not bigs: return None
    chain=[bigs[-1]]
    for c in reversed(bigs[:-1]):
        gap=chain[0][0]-(c[0]+c[2])
        if gap<=14: chain.insert(0,c)
        else: break
    digs=''
    for c in chain:
        l,d=nearest(c[5],bcen,bl,(16,24))
        if l=='?' or d>14: return None
        digs+=l
    decs=[c for c in comps if 13<=c[3]<=20 and abs(c[0]-xdec)<=9 and c[2]<=16]
    if not decs: return None
    l,d=nearest(decs[0][5],dcen,dl,(12,18))
    if l=='?' or d>DT: return None
    return int(digs)+int(l)/10
def run(path):
    cap=cv2.VideoCapture(path); out=[]; n=0
    while True:
        ok,f=cap.read()
        if not ok: break
        out.append((read_player(region(f,P1),130),read_player(region(f,P2),90)))
        n+=1
    return out
if __name__=='__main__':
    res=run(sys.argv[1])
    pickle.dump(res,open(sys.argv[2],'wb'))
    a=[r[0] for r in res]; b=[r[1] for r in res]
    print('frames',len(res),'P1 read',sum(x is not None for x in a),'P2 read',sum(x is not None for x in b))
