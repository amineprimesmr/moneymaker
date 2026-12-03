# Bannière App Store (iOS 27) : python3 banniere.py <dossier de sortie>
# Entête de fiche 3840x1646 (logo, sans texte) + image de recherche 3840x2560 (fr, en).
from PIL import Image,ImageDraw,ImageFont,ImageFilter,ImageChops
import numpy as np,sys,os
O=sys.argv[1];os.makedirs(O,exist_ok=True)
R=os.path.expanduser('~/Developer/moneymaker');M=R+'/marketing/appstore-screenshots/public'
Image.MAX_IMAGE_PIXELS=None
PAN=Image.open(M+'/bg/panorama-topaz-7920.jpg').convert('RGB')
LOGO=Image.open(R+'/branding/moneymaker-logo-white.png').convert('RGBA');LOGO=LOGO.crop(LOGO.getchannel('A').getbbox())
F='/System/Library/Fonts/Supplemental/Impact.ttf'
def fond(W,H,box):
    return np.asarray(PAN.crop(box).resize((W,H),Image.LANCZOS)).astype(np.float32)
def halo(im,mask,blur,color,k):
    g=mask.filter(ImageFilter.GaussianBlur(blur)).point(lambda v:min(255,int(v*k)))
    im.paste(color,(0,0),g)
def logo(im,cx,cy,w):
    l=LOGO.resize((w,round(LOGO.height*w/LOGO.width)),Image.LANCZOS);x,y=cx-l.width//2,cy-l.height//2
    m=Image.new('L',im.size,0);m.paste(l.getchannel('A'),(x,y))
    halo(im,m,70,(0,0,0),1.5);im.paste(l.convert('RGB'),(x,y),l.getchannel('A'));return (x,y,x+l.width,y+l.height)
# --- entête : une seule idée, le logo
W,H=3840,1646;S=4
bw=1640;bh=bw*H/W;cx,top=921,675-.655*bh
a=fond(W,H,tuple(round(v*S) for v in(cx-bw/2,top,cx+bw/2,top+bh)))
yy,xx=np.mgrid[0:H,0:W]
d=np.exp(-(((xx-1920)/900)**4+((yy-790)/330)**4))            # assombrit derrière le logo
v=np.clip(1.06-.5*np.abs((xx-1920)/1920)**2.4,0,1)
a*=(v*(1-.8*d))[...,None];a*=np.clip((H-yy)/420,.12,1)[...,None]
im=Image.fromarray(np.clip(a,0,255).astype(np.uint8))
print('logo',logo(im,1920,800,1560));im.save(O+'/header.png')
# accueil en anglais : mêmes libellés que l'app en anglais, reposés sur la capture française
def home(lang):
    s=Image.open(M+'/screenshots/apple/iphone/fr/01.png').convert('RGB')
    if lang=='fr': return s
    a=np.asarray(s).astype(np.float32).copy();N='/System/Library/Fonts/HelveticaNeue.ttc'
    L=[(150,155,459,'Today',None,570),(158,158,1063,'Revenue','(28 days)',480),(168,168,1364,'Paying users',None,560),(158,158,1669,'Downloads','(28 days)',590)]
    for x,_,y,_t,_u,x1 in L:
        y0,y1=y-44,y+22;t,b=a[y0-4:y0,x:x1].mean(0),a[y1:y1+4,x:x1].mean(0);g=np.linspace(0,1,y1-y0)[:,None,None];a[y0:y1,x:x1]=t*(1-g)+b*g
    x,x1,y0,y1=360,860,1928,1986;t,b=a[y0-4:y0,x:x1].mean(0),a[y1:y1+4,x:x1].mean(0);g=np.linspace(0,1,y1-y0)[:,None,None];a[y0:y1,x:x1]=t*(1-g)+b*g
    s=Image.fromarray(a.astype(np.uint8));d=ImageDraw.Draw(s);d.text((603,1957),'Show more data',font=ImageFont.truetype(N,37,index=0),fill=(235,235,238),anchor='mm')
    f,f2=ImageFont.truetype(N,41),ImageFont.truetype(N,31)
    for _,x,y,t,u,_x in L:
        d.text((x+4,y),t,font=f,fill=(150,150,154),anchor='ls')
        if u:d.text((x+14+f.getlength(t),y),u,font=f2,fill=(112,112,116),anchor='ls')
    return s
# --- recherche : interface + accroche courte
W,H=3840,2560
def recherche(lang,l1,l2):
    bw=1500;bh=bw*H/W;a=fond(W,H,tuple(round(v*S) for v in(921-bw/2,60,921+bw/2,60+bh)))
    xx=np.arange(W)[None,:];yy=np.arange(H)[:,None];a*=(np.clip(.62-.0*xx,0,1)*np.clip((H-yy)/900,.1,1))[...,None]
    im=Image.fromarray(a.astype(np.uint8))
    # téléphone
    s=home(lang);w=1010;s=s.resize((w,round(s.height*w/s.width)),Image.LANCZOS)
    x,y,b,r=1985,680,24,150;hh=s.height
    fr=Image.new('L',(W,H+1200),0);ImageDraw.Draw(fr).rounded_rectangle((x-b,y-b,x+w+b,y+hh+b),r+b,fill=255);fr=fr.crop((0,0,W,H))
    halo(im,fr,90,(0,0,0),1.2);im.paste((58,60,66),(0,0),fr)
    inn=Image.new('L',(W,H+1200),0);ImageDraw.Draw(inn).rounded_rectangle((x-b+7,y-b+7,x+w+b-7,y+hh+b-7),r+b-7,fill=255);im.paste((8,8,10),(0,0),inn.crop((0,0,W,H)))
    m=Image.new('L',s.size,0);ImageDraw.Draw(m).rounded_rectangle((0,0,w-1,hh-1),r,fill=255);im.paste(s,(x,y),m)
    # logo + accroche
    X0,X1=836,1880;c=(X0+X1)//2
    logo(im,c,930,960)
    f1=ImageFont.truetype(F,200)
    z=ImageFont.truetype(F,100).getlength(l2);f2=ImageFont.truetype(F,int(100*1044/z))
    m=Image.new('L',(W,H),0);dd=ImageDraw.Draw(m);base=1340;dd.text((c,base),l1,font=f1,fill=255,anchor='ms');cap=f2.getbbox('H',anchor='ls');dd.text((c,base+46-cap[1]),l2,font=f2,fill=255,anchor='ms')
    halo(im,m,60,(0,0,0),1.3);g=np.clip((yy-1180)/520,0,1)[...,None]
    t=(np.array([255,255,255])*(1-g)+np.array([176,182,194])*g)*np.ones((H,W,1));im.paste(Image.fromarray(t.astype(np.uint8)),(0,0),m)
    print(lang,m.getbbox());im.save(f'{O}/search-{lang}.png')
recherche('fr','TES VENTES','EN DIRECT');recherche('en','YOUR SALES','IN REAL TIME')
