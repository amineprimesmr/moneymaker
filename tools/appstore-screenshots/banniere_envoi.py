# Dépose la bannière sur App Store Connect : python3 banniere_envoi.py <id version> <dossier images>
import json,sys,time,subprocess,urllib.request,os
V,D=sys.argv[1:3];B='https://api.appstoreconnect.apple.com/v1'
T=subprocess.run(['asc','auth','token','--confirm'],capture_output=True,text=True).stdout.strip()
def api(m,p,b=None):
    r=urllib.request.Request(B+p,method=m,data=json.dumps(b).encode() if b else None,headers={'Authorization':'Bearer '+T,'Content-Type':'application/json'})
    try: x=urllib.request.urlopen(r).read();return json.loads(x) if x else {}
    except urllib.error.HTTPError as e: sys.exit(f'{m} {p} {e.code} {e.read().decode()[:900]}')
lib=api('GET','/apps/6821596839/assetLibrary')['data']['id'];print('bibliothèque',lib)
def envoi(f):
    X='Videos' if f.endswith('mp4') else 'Images';K='appAssetLibrary'+X
    p=f'{D}/{f}';n=os.path.getsize(p)
    r=api('POST','/'+K,{'data':{'type':K,'attributes':{'category':'CREATIVE_ASSETS','fileName':f,'fileSize':n},'relationships':{'assetLibrary':{'data':{'type':'appAssetLibraries','id':lib}}}}})['data']
    raw=open(p,'rb').read()
    for o in r['attributes']['uploadOperations']:
        q=urllib.request.Request(o['url'],method=o['method'],data=raw[o['offset']:o['offset']+o['length']],headers={h['name']:h['value'] for h in o['requestHeaders']});urllib.request.urlopen(q)
    api('PATCH','/'+K+'/'+r['id'],{'data':{'type':K,'id':r['id'],'attributes':{'uploaded':True}}})
    for _ in range(150):
        a=api('GET','/'+K+'/'+r['id'])['data']['attributes']
        if a['state'] not in('AWAITING_UPLOAD','UPLOAD_COMPLETE'): break
        time.sleep(4)
    print(f,r['id'],a);return r['id']
I={f:envoi(f) for f in('banniere-fr.mp4','banniere-en.mp4','search-fr.png','search-en.png')}
for l in api('GET',f'/appStoreVersions/{V}/appStoreVersionLocalizations')['data']:
    lang=l['attributes']['locale'];old=api('GET',f"/appStoreVersionLocalizations/{l['id']}/placements")['data']
    for k,f in(('PRODUCT_PAGE_HEADER_ASSET',f'banniere-{lang[:2]}.mp4'),('APP_STORE_SEARCH_RESULTS_ASSET','search-fr.png' if lang[:2]=='fr' else 'search-en.png')):
        for o in old:
            if o['attributes']['placementType']==k: api('DELETE','/appAssetLibraryPlacements/'+o['id'])
        x=api('POST','/appAssetLibraryPlacements',{'data':{'type':'appAssetLibraryPlacements','attributes':{'placementType':k},'relationships':{'appStoreVersionLocalization':{'data':{'type':'appStoreVersionLocalizations','id':l['id']}},('video' if f.endswith('mp4') else 'image'):{'data':{'type':'appAssetLibrary'+('Videos' if f.endswith('mp4') else 'Images'),'id':I[f]}}}}})
        print(lang,k,x['data']['id'])
