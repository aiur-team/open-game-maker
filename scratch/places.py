import json,glob,os,sys
for kind in sys.argv[1:]:
    print('==',kind)
    n=0
    for path in sorted(glob.glob(f'/home/user/wt/out/3791b/{kind}/*.json')):
        name=os.path.basename(path)[:-5]
        data=json.load(open(path))
        for state,d in data.items():
            if not isinstance(d,dict) or 'card' not in d: continue
            n+=1
            w,h=d['window']; c=d['card']
            notes=[]
            for part,v in (d.get('reach') or {}).items():
                if v is not None and v!=[True,True]: notes.append(f'{part} reach {v}')
            if d.get('sideways'): notes.append('sideways')
            if c[1]<0 or c[3]>h: notes.append(f'card {c[1]:.0f}-{c[3]:.0f} of {h}')
            p,s=d.get('plus'),d.get('send') or d.get('mic')
            if p and s and abs(p[3]-s[3])>1: notes.append(f'plus bottom {p[3]:.0f}, right button bottom {s[3]:.0f}')
            if p and abs((c[3]-p[3])-(p[0]-c[0]))>1.5: notes.append(f'plus corner {p[0]-c[0]:.0f}/{c[3]-p[3]:.0f}')
            if notes: print(f'{name:26}{state:9}','; '.join(notes))
    print(n,'states looked at')
