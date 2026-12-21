"""Observe an eligible public Social page on the Google Android test device. Never interact with a creative."""
import re,subprocess,time,xml.etree.ElementTree as ET
def adb(*args):
    return subprocess.run(['adb',*args],capture_output=True,text=True,timeout=30).stdout.strip()
app='new.ai.lordai.net'
assert '1' in [adb('shell','getprop',p) for p in ('ro.kernel.qemu','ro.boot.qemu')]
def ui():
    adb('shell','uiautomator','dump','/sdcard/view.xml')
    raw=adb('exec-out','cat','/sdcard/view.xml')
    return list(ET.fromstring(raw).iter('node')) if raw.startswith('<?xml') else []
def tap(node):
    assert node.get('enabled')=='true' and node.get('package')==app
    x,y,r,b=map(int,re.findall(r'\d+',node.get('bounds')))
    assert r>x and b>y and x>=0 and y>=0
    adb('shell','input','tap',str((x+r)//2),str((y+b)//2))
def detect(nodes):
    strings=[n.get('text','')+' '+n.get('content-desc','') for n in nodes if n.get('package')==app]
    logs=adb('logcat','-d','-s','Ads','UserMessagingPlatform','FirebaseMessaging','FirebaseApp')
    view=adb('shell','dumpsys','activity','top')
    print('Social content',any('Discover' in x or 'Following' in x for x in strings))
    print('Google test ad label',any(re.search(r'test ad|test banner|success.*320',x,re.I) for x in strings))
    print('Loaded native AdManagerAdView','com.google.android.gms.ads.admanager.AdManagerAdView' in view)
    print('Test device',bool(re.search('test device|test ad',logs,re.I)))
    print('Ad load error codes',re.findall('Ad failed to load: ([0-9]+)',logs))
    print('Consent signal',bool(re.search('consent|UMP|UserMessagingPlatform',logs,re.I)))
    print('Consent config error',bool(re.search('no (published|available)|no messages|invalid app id|misconfiguration|publisher misconfig|[Nn]o .*consent form',logs,re.I)))
    print('Web challenge visible',any(re.search('checking your browser|verify you are human|just a moment|security verification',x,re.I) for x in strings))
    print('FCM config error',bool(re.search('BAD CONFIG|Failed to get FIS|failed to fetch|invalid API key|SERVICE_NOT_AVAILABLE',logs,re.I)))
nodes=[]
for _ in range(7):
    nodes=ui()
    links=[n for n in nodes if n.get('package')==app and (n.get('text','').strip()=='Social' or n.get('content-desc','').strip()=='Social') and n.get('clickable')=='true']
    if len(links)==1:
        tap(links[0])
        print('Opened Social, Android emulator test mode, no ad interaction.')
        time.sleep(14)
        nodes=ui()
        break
    time.sleep(2)
else:
    print('Public Social link not available')
detect(nodes)
