import cv2,sys,subprocess,numpy as np,pickle,collections,random
random.seed(11)
def tess_g(g,psm=13):
    t=cv2.resize(g,None,fx=max(2,150//g.shape[0]),fy=max(2,150//g.shape[0]),interpolation=cv2.INTER_CUBIC)
    t=cv2.GaussianBlur(t,(5,5),0); _,t=cv2.threshold(t,110,255,cv2.THRESH_BINARY)
    t=255-t; t=cv2.copyMakeBorder(t,40,40,40,40,cv2.BORDER_CONSTANT,value=255)
    cv2.imwrite('/tmp/_f.png',t)
    r=subprocess.run(['tesseract','/tmp/_f.png','-','--psm',str(psm),'-c','tessedit_char_whitelist=0123456789'],capture_output=True,text=True)
    return r.stdout.strip()
def build(glyphs,K,votes=9):
    G=np.array([g.flatten()/255 for g in glyphs],np.float32)
    _,lab,cen=cv2.kmeans(G,K,None,(cv2.TERM_CRITERIA_EPS+cv2.TERM_CRITERIA_MAX_ITER,80,0.01),6,cv2.KMEANS_PP_CENTERS)
    lab=lab.flatten(); labels={}
    for c in range(K):
        idx=[i for i in range(len(glyphs)) if lab[i]==c]
        if not idx: continue
        v=collections.Counter(tess_g(glyphs[i]) for i in random.sample(idx,min(votes,len(idx))))
        top,cnt=v.most_common(1)[0]
        tot=sum(v.values())
        labels[c]=(top if (cnt/tot>=0.6 and top!='' and len(top)==1) else '?',cnt/tot,len(idx),dict(v))
    return cen,lab,labels
