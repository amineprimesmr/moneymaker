# Bannière animée App Store (3840x1646, 60 i/s, 10 s) : python3 banniere_video.py <dossier> <fr|en> [image n]
# Logo sur fond noir + notifications de l'intro de l'app (OnboardingIntro.swift : pile, ressort, texte) en verre liquide.
from PIL import Image,ImageDraw,ImageFont,ImageFilter
import numpy as np,sys,subprocess,math,os
from scipy.ndimage import map_coordinates,gaussian_filter
O,lang=sys.argv[1:3];W,H,FPS,DUR=3840,1646,60,10;R=os.path.expanduser('~/Developer/moneymaker');fr=lang=='fr'
Q=1640/378                              # 1 pt iPhone = 4,3 px
CW,CH,RAD=1640,round(66*Q),26*Q;TOP=270;X0,X1,Y0,Y1=940,2900,0,1640;RW,RH=X1-X0,Y1-Y0;CX=1920-X0
def F(s,w):
    f=ImageFont.truetype('/System/Library/Fonts/SFNS.ttf',round(s*Q));f.set_variation_by_name(w);return f
SALES=[.35,1.45,2.25,2.95,3.6,4.15,4.65,5.1,5.55,6.0,6.45,6.9];FADE=8.9
AM=[29.0,59.0,9.99,34.99,99.0,19.99]
def prix(v): return f'{v:.2f}'.replace('.',',')+' €' if fr else f'${v:.2f}'
MARK=Image.open(R+'/app/MoneyMakerApp/Assets.xcassets/AppMark.imageset/appmark.png').convert('RGB')
def premul(im):
    a=np.asarray(im.convert('RGBA')).astype(np.float32);a=a.copy();a[...,:3]*=a[...,3:]/255;return Image.fromarray(a.astype(np.uint8))
def contenu(v):
    s=2;o=Image.new('RGBA',(CW,CH));ic=round(40*Q);Z=4
    m=Image.new('L',(ic*Z,ic*Z));ImageDraw.Draw(m).rounded_rectangle((0,0,ic*Z-1,ic*Z-1),9.5*Q*Z,fill=255)
    o.paste(MARK.resize((ic,ic),Image.LANCZOS),(round(14*Q),round(13*Q)),m.resize((ic,ic),Image.LANCZOS))
    d=ImageDraw.Draw(o);x=round(65*Q);d.text((x,round(29.5*Q)),'MoneyMaker',font=F(15,'Semibold'),fill='white',anchor='ls')
    d.text((CW-round(14*Q),round(29.5*Q)),'maintenant' if fr else 'now',font=F(13,'Regular'),fill=(255,255,255,140),anchor='rs')
    d.text((x,round(48.5*Q)),('Nouvelle vente de ' if fr else 'New sale: ')+prix(v),font=F(15,'Regular'),fill='white',anchor='ls');return premul(o)
K=[contenu(v) for v in AM]
L0=Image.open(R+'/branding/moneymaker-logo-white.png').convert('RGBA');L0=L0.crop(L0.getchannel('A').getbbox());LW=1560;L0=L0.resize((LW,round(L0.height*LW/L0.width)),Image.LANCZOS)
base=Image.new('RGBA',(RW,RH));base.paste(L0,(CX-LW//2,745));a=np.asarray(base.getchannel('A')).astype(np.float32)/255
LOGO=np.asarray(base.convert('RGB')).astype(np.float32)/255*a[...,None];HALO=gaussian_filter(a,52)*.30+gaussian_filter(a,16)*.10
def sp(t):                              # .spring(response: 0.5, dampingFraction: 0.88)
    if t<=0: return 0.
    z,w=.88,2*math.pi/.5;wd=w*math.sqrt(1-z*z);return 1-math.exp(-z*w*t)*(math.cos(wd*t)+z*w/wd*math.sin(wd*t))
def verre(bg,cx,cy,sc,op,im,vu=1):
    w,h,r=CW*sc,CH*sc,RAD*sc;m=70;x0,x1=max(0,int(cx-w/2-m)),min(RW,int(cx+w/2+m));y0,y1=max(0,int(cy-h/2-m)),min(RH,int(cy+h/2+m))
    if y1-y0<4: return bg
    yy,xx=np.mgrid[y0:y1,x0:x1].astype(np.float32);px,py=xx-cx+.5,yy-cy+.5
    qx,qy=np.abs(px)-(w/2-r),np.abs(py)-(h/2-r);mx,my=np.maximum(qx,0),np.maximum(qy,0);ln=np.hypot(mx,my)
    d=ln+np.minimum(np.maximum(qx,qy),0)-r                       # distance signée au bord
    nx=np.where(ln>0,mx/np.maximum(ln,1e-4),(qx>qy)*1.)*np.sign(px);ny=np.where(ln>0,my/np.maximum(ln,1e-4),(qy>=qx)*1.)*np.sign(py)
    mask=np.clip(.5-d,0,1)[...,None]
    sub=bg[y0:y1,x0:x1].copy()
    # ombre portée
    sh=np.clip(1-np.maximum(d-2,0)/60,0,1)**2*.55;sub0=sub*(1-(sh*(1-mask[...,0])*op)[...,None])
    # réfraction : la matière épaisse du bord courbe ce qu'il y a derrière
    e=np.clip(1+d/46,0,1)**2.2;dx,dy=nx*e*64,ny*e*64
    bl=np.stack([gaussian_filter(sub[...,c],13) for c in range(3)],-1);sb=np.stack([gaussian_filter(sub[...,c],4) for c in range(3)],-1)
    def ech(src,k): return np.stack([map_coordinates(src[...,c],[yy-y0-dy*(k+.05*(c-1)),xx-x0-dx*(k+.05*(c-1))],order=1,mode='nearest') for c in range(3)],-1)
    ref=ech(bl,1.)*(1-e[...,None]*.7)+ech(sb,1.)*(e[...,None]*.7)
    v=(py/h+.5)[...,None]
    g=ref*.78+np.array([.128,.130,.140])*(1.10-.34*v)            # teinte du verre sombre d'iOS
    # reflets : liseré spéculaire (haut gauche / bas droite), lueur interne
    li=np.clip(1-np.abs(d+1.8)/1.9,0,1);ang=-(nx*.45+ny*.89);spec=.16+.62*np.clip(ang,0,1)**1.4+.34*np.clip(-ang,0,1)**1.8
    along=.65+.35*np.cos(px/w*2*math.pi*1.0+.9);g=g+(li*spec*along)[...,None]
    g=g+((np.clip(1+d/30,0,1)**2.6)*(.055+.12*np.clip(ang,0,1)+.06*np.clip(-ang,0,1)))[...,None]
    q=1/sc;c=np.asarray(im.transform((x1-x0,y1-y0),Image.AFFINE,(q,0,CW/2-(cx-x0)*q,0,q,CH/2-(cy-y0)*q),Image.BICUBIC)).astype(np.float32)/255*vu
    g=g*(1-c[...,3:])+c[...,:3];k=mask*op;out=bg.copy();out[y0:y1,x0:x1]=sub0*(1-k)+np.clip(g,0,1)*k;return out
def frame(n):
    t=n/FPS;p=sum(math.exp(-(t-s)*5)*(1-math.exp(-(t-s)*45)) for s in SALES if t>s);p=min(p,1)
    bg=np.repeat((HALO*(1+.55*p))[...,None],3,-1)*(1-LOGO.max(2,keepdims=True))+LOGO
    fo=1-np.clip((t-FADE)/.35,0,1);fo=fo*fo*(3-2*fo)
    L=[]
    for k,s in enumerate(SALES):
        if t<=s or fo<=0: continue
        i=sum(sp(t-u) for u in SALES[k+1:]);a=sp(t-s)
        if i>=4: continue
        sc=1-.05*i;op=max(0,1-.25*i)*min(1,a)*fo
        bot=TOP+CH+10*Q*i-120*Q*(1-a);L.append((i,bot-CH*sc/2,sc,op,k))
    for i,y,sc,op,k in sorted(L,reverse=True):
        if op>.004: bg=verre(bg,CX,y,sc,op,K[(k+1)%6],max(0,1-1.5*i))
    f=np.zeros((H,W,3),np.uint8);f[Y0:Y1,X0:X1]=(np.clip(bg,0,1)*255+.5).astype(np.uint8);return f
if __name__=='__main__':
    if len(sys.argv)>3: Image.fromarray(frame(int(sys.argv[3]))).save(f'{O}/v-{lang}-{sys.argv[3]}.png');sys.exit()
    from multiprocessing import get_context
    ff=subprocess.Popen(['ffmpeg','-y','-loglevel','error','-f','rawvideo','-pix_fmt','rgb24','-s',f'{W}x{H}','-r','60','-i','-','-f','lavfi','-i','anullsrc=r=48000:cl=stereo','-shortest','-c:a','aac','-b:a','128k','-c:v','libx264','-profile:v','high','-preset','medium','-crf','10','-pix_fmt','yuv420p','-vf','scale=out_color_matrix=bt709:out_range=tv,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709','-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709','-movflags','+faststart',f'{O}/banniere-{lang}.mp4'],stdin=subprocess.PIPE)
    with get_context('fork').Pool(4) as po:
        for f in po.imap(frame,range(DUR*FPS),4): ff.stdin.write(f.tobytes())
    ff.stdin.close();print(ff.wait())
