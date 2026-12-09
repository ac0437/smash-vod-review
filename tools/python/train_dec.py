import cv2,sys,pickle,numpy as np
sys.path.insert(0,'.')
import train
d=pickle.load(open('dec_all.pkl','rb'))
G=[cv2.resize(g*255,(12,18),interpolation=cv2.INTER_AREA) for _,_,_,g in d]
cen,lab,labels=train.build(G,70,votes=7)
pickle.dump((cen,lab,labels,[(t,f,p) for t,f,p,_ in d]),open('dec2_raw.pkl','wb'))
# montage
tiles=[]
for c in range(70):
    if c not in labels: continue
    im=(cen[c].reshape(18,12)*255).astype(np.uint8)
    im=cv2.resize(im,(72,108),interpolation=cv2.INTER_NEAREST)
    im=cv2.cvtColor(im,cv2.COLOR_GRAY2BGR)
    L=labels[c]
    cv2.putText(im,f'{c}:{L[0]} {int(L[1]*100)}% n{L[2]}',(1,12),cv2.FONT_HERSHEY_SIMPLEX,0.38,(0,255,255),1)
    tiles.append(im)
while len(tiles)%10: tiles.append(np.zeros_like(tiles[0]))
cv2.imwrite('feas/dec_clusters.png',np.vstack([np.hstack(tiles[i:i+10]) for i in range(0,len(tiles),10)]))
print(len(labels))
