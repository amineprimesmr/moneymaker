# Met à jour les écrans des captures depuis des captures iPhone : python3 ecrans.py <dossier> <ancien écran 9:41>
# Barre d'état remise à 9:41, cartes mises en avant redécoupées dans les nouveaux écrans.
from PIL import Image,ImageDraw,ImageFilter
import numpy as np,json,sys
I,OLD=sys.argv[1],sys.argv[2];W,H=1206,2622;K=W/921
bar=np.asarray(Image.open(OLD).convert('RGB').crop((0,0,W,170))).astype(np.float32)
def screen(n,out):
    a=np.asarray(Image.open(f'{I}/{n}.webp').convert('RGB')).astype(np.float32).copy()
    for x0,x1 in((95,255),(645,845)):           # efface heure, lune, réseau, batterie
        t,b=a[40:46,x0:x1].mean(0),a[92:98,x0:x1].mean(0);g=np.linspace(0,1,52)[:,None,None]
        a[43:95,x0:x1]=t*(1-g)+b*g
    im=Image.fromarray(a.astype(np.uint8)).resize((W,H),Image.LANCZOS).filter(ImageFilter.UnsharpMask(1.4,60,2))
    a=np.asarray(im).astype(np.float32).copy();m=np.zeros((170,W,1),np.float32)
    for x0,x1 in((140,310),(850,1115)): m[60:140,x0:x1]=np.clip((bar[60:140,x0:x1].max(2,keepdims=True)-24)/40,0,1)
    a[:170]=a[:170]*(1-m)+bar*m
    im=Image.fromarray(a.astype(np.uint8));im.save(f'public/screenshots/apple/iphone/fr/{out}.png');return im
def pop(im,box,r,out):                          # carte détachée : coins, liseré, ombre
    c=im.crop([round(v*K) for v in box]);s=1104/c.width;c=c.resize((1104,round(c.height*s)),Image.LANCZOS).filter(ImageFilter.UnsharpMask(1.6,50,2))
    w,h=c.size;S=3;r=round(r*K*s);m=Image.new('L',(w*S,h*S),0);ImageDraw.Draw(m).rounded_rectangle((0,0,w*S-1,h*S-1),r*S,fill=255);m=m.resize((w,h),Image.LANCZOS)
    o=Image.new('RGBA',(w+280,h+280));sh=Image.new('L',o.size,0);sh.paste(m,(140,168));sh=sh.filter(ImageFilter.GaussianBlur(36)).point(lambda v:int(v*.8))
    o.paste((0,0,0,255),(0,0),sh);l=Image.new('RGBA',o.size);l.paste(c,(140,140),m);o=Image.alpha_composite(o,l)
    e=Image.new('L',(w*S,h*S),0);ImageDraw.Draw(e).rounded_rectangle((S,S,w*S-S,h*S-S),r*S,outline=110,width=2*S);e=e.resize((w,h),Image.LANCZOS)
    g=Image.new('RGBA',o.size);x=Image.new('RGBA',(w,h),(255,255,255,255));x.putalpha(e);g.paste(x,(140,140));Image.alpha_composite(o,g).save(f'public/pops/{out}.png');return o.size
home,tx,rank,day,globe=screen(7,'01'),screen(8,'04'),screen(9,'05'),screen(11,'06'),screen(12,'03')
P={'mm_1':('mrr',pop(home,(34,521,888,730),62,'mrr')),'mm_5':('rank',pop(rank,(42,1414,879,1564),44,'rank')),
   'mm_4':('vente',pop(tx,(34,1441,888,1586),52,'vente')),'mm_6':('ventes',pop(day,(34,1017,888,1195),50,'ventes'))}
Y={'mm_5':2190,'mm_4':2222,'mm_6':1788}
p='app-store-screenshots.json';D=json.load(open(p))
for s in D['slidesByDevice'][D['device']]:
    if s['id'] not in P: continue
    n,(w,h)=P[s['id']]
    if s['id']=='mm_1':
        for e in s['imageElements']:
            if e['id']=='p1': e['transform'].update(x=-52,y=1590,width=1423,height=round(1423*h/w))
        continue
    tw=1290;e={'id':'pop','src':f'/pops/{n}.png','transform':{'x':(1320-tw)//2,'y':Y[s['id']],'width':tw,'height':round(tw*h/w),'rotation':0,'zIndex':6},'fit':'contain'}
    s['imageElements']=[x for x in s['imageElements'] if x['id']=='title']+[e]
json.dump(D,open(p,'w'),ensure_ascii=False,indent=2)
