"""Disposable device only. No user logins, ad interaction or push sends."""
import subprocess,time,re,xml.etree.ElementTree as ET
def adb(*args):
    return subprocess.run(['adb',*args],capture_output=True,text=True,timeout=30).stdout.strip()
def ui():
    adb('shell','uiautomator','dump','/sdcard/window.xml')
    raw=adb('exec-out','cat','/sdcard/window.xml')
    return list(ET.fromstring(raw).iter('node')) if raw.startswith('<?xml') else []
def pick(nodes,text):
    return next((node for node in nodes if node.get('package')==app and node.get('text','').lower().startswith(text.lower())),None)
def tap(node):
    assert node is not None and node.get('enabled')=='true'
    x,y,r,b=map(int,re.findall(r'\d+',node.get('bounds')))
    adb('shell','input','tap',str((x+r)//2),str((y+b)//2))
app='new.ai.lordai.net'
assert adb('shell','getprop','debug.firebase.analytics.app')==app
print('Android 14 with Google APIs. Analytics debug flag verified.')
start=adb('shell','am','start','-W','-n',app+'/net.lordai.mobile.WorkspaceActivity')
print('launch', 'Status: ok' in start)
def flags():
    log=adb('logcat','-d')
    for name,pattern in [
      ('startup','FirebaseApp initialization successful|Initializing all Firebase APIs'),
      ('debug mode','Faster debug mode event logging enabled|Debug-level message logging enabled|Debug mode is enabled'),
      ('logged screen','Logging event.*(screen_view|_vs)|Event recorded.*_vs'),
      ('upload 2xx','Successful upload|[Uu]pload.*(200|204)'),
      ('API config error','BAD CONFIG|invalid API key|Firebase Installations Service is unavailable'),
      ('runtime crash','FATAL EXCEPTION.*main'),
      ('ads consent config absent','no available form|no available message|no message configured')]:
        print(name, bool(re.search(pattern,log,re.I)))
print('Look for the actual first-run consent UI with a fresh, empty app store.')
for attempt in range(8):
    nodes=ui()
    analytics=pick(nodes,'Usage analytics')
    if analytics is not None: break
    time.sleep(2)
if analytics is None:
    flags()
    print('app active',any(n.get('package')==app for n in nodes))
    print('web challenge visible',any(re.search('checking your browser|verify you are human|just a moment|performing security verification',n.get('text',''),re.I) for n in nodes))
    raise SystemExit('No consent screen. Check policy availability on fresh install.')
print('Android policy received and native controls enabled',analytics.get('enabled'))
assert analytics.get('checked')=='false'
tap(analytics)
nodes=ui()
assert pick(nodes,'Usage analytics').get('checked')=='true'
assert pick(nodes,'Notifications').get('checked')=='false'
tap(pick(nodes,'Save and continue'))
print('Opted into analytics on this ephemeral test device only. No notifications or ad interactions.')
time.sleep(12)
flags()
time.sleep(12)
flags()
