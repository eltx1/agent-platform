// Public GAM identifiers, never credentials. Server releases contain lib and
// public only, so the build test checks these IDs against mobile/gam-app-ids.json.
const network='23374456398';
const base='/'+network+'/LordAI/';
export const publisherInventory={
  network,name:'HORUS MEDIA GROUP LTD',
  apps:{
    android:'ca-app-pub-8725008606772789~2216484547',
    ios:'ca-app-pub-8725008606772789~8026893628'
  },
  defaults:{
    web:{feed:base+'web_feed',rail:base+'web_rail'},
    pwa:{feed:base+'pwa_feed',rail:base+'pwa_rail'},
    android:{feed:base+'android_banner'},
    ios:{feed:base+'ios_banner'}
  }
};
// Google Ad Manager's app-ads.txt generator on this network returned one
// direct seller. The web file is already managed separately and must survive.
export const inventorySeed={
  surfaces:publisherInventory.defaults,
  files:{'app-ads.txt':'google.com, pub-9084804396784050, DIRECT, f08c47fec0942fa0\n'}
};
