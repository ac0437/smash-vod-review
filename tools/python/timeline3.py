import pickle,sys
FPS=60
res=pickle.load(open(sys.argv[1],'rb'))
NAMES=dict(enumerate(sys.argv[3].split(',')))
MINRUN=2
def clean(series):
    """runs first (drop flicker), then repair dropped/extra leading digit against the previous accepted value"""
    raw=[]
    for n,r in enumerate(series):
        if r is None: continue
        if raw and raw[-1][1]==r: raw[-1][2]+=1
        else: raw.append([n,r,1])
    raw=[x for x in raw if x[2]>=MINRUN]
    out=[]; last=None
    MAXJ=60
    for n,r,l in raw:
        if last is None: c=r
        elif r==0.0 and last>0: c=0.0
        elif last-0.05<=r<=last+MAXJ: c=r
        else:
            L=len(str(int(r)))
            cand=[round(d*10**L+r,1) for d in range(1,10)]            # a leading digit was dropped
            if L>=2: cand.append(round(r%10**(L-1),1))                # an extra leading digit was read
            ok=[x for x in cand if x>=0 and last-0.05<=x<=last+45]
            if ok: c=min(ok,key=lambda x:x-last)
            else: continue
        if out and out[-1][1]==c: out[-1][2]+=l
        else: out.append([n,c,l])
        last=c
    return out
def ts(n):
    s=n/FPS; return f'{int(s//60)}:{s%60:04.1f}'
events=[]   # (frame, player_hit, kind, before, after)
for p in (0,1):
    runs=clean([r[p] for r in res])
    for i in range(1,len(runs)):
        n,v,_=runs[i]; pv=runs[i-1][1]; pn=runs[i-1][0]
        if v>pv: events.append((n,p,'hit',pv,v))
        elif v==0.0 and pv>0: events.append((n,p,'reset',pv,v))
events.sort()
# group hits into combos
GAP=int(1.0*FPS)
combos=[]; cur={}
for n,p,k,a,b in events:
    if k=='reset':
        combos.append(('KO?',n,p,a,b,None)); cur.pop(p,None); continue
    c=cur.get(p)
    if c and n-c['last']<=GAP:
        c['hits'].append((n,a,b)); c['last']=n; c['end']=b
    else:
        c={'start':n,'last':n,'begin':a,'end':b,'hits':[(n,a,b)]}; cur[p]=c; combos.append(('combo',n,p,a,b,c))
print(f'{"time":>7}  event')
for kind,n,p,a,b,c in sorted(combos,key=lambda x:x[1]):
    atk=NAMES[1-p]; vic=NAMES[p]
    if kind=='KO?':
        print(f'{ts(n):>7}  RESET: {vic} percent {a:.1f} -> 0.0  (stock lost / new game)')
    else:
        hs=c['hits']; dmg=c['end']-c['begin']
        steps=' '.join(f'{b-a:.1f}' for _,a,b in hs)
        print(f'{ts(n):>7}  {atk} hits {vic}: {c["begin"]:.1f}% -> {c["end"]:.1f}%  (+{dmg:.1f}, {len(hs)} hit{"s" if len(hs)>1 else ""}, {(c["last"]-c["start"])/FPS:.1f}s)  steps: {steps}')
pickle.dump((events,combos),open(sys.argv[2],'wb'))
