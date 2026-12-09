import pickle,json,numpy as np
bc,bl=pickle.load(open('big_model.pkl','rb')); dc,dl=pickle.load(open('dec_model2.pkl','rb'))
bL=[(bl[i][0] if i in bl else '?') for i in range(len(bc))]
dL=[(dl[i][0] if i in dl else '?') for i in range(len(dc))]
q=lambda a:[round(float(x),3) for x in a.flatten()]
m=dict(big=dict(w=16,h=24,labels=bL,data=q(bc)),dec=dict(w=12,h=18,labels=dL,data=q(dc)))
json.dump(m,open('port/models.json','w'),separators=(',',':'))
print(len(json.dumps(m)),bL,dL[:10])
