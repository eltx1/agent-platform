function element(tag,text,cls){
  const node=document.createElement(tag);
  if(text!=null)node.textContent=text;
  if(cls)node.className=cls;
  return node;
}

function money(minor,locale){
  const amount=BigInt(minor);
  const cents=new Intl.NumberFormat(locale,{minimumIntegerDigits:2}).format(amount%100n);
  return new Intl.NumberFormat(locale,{style:'currency',currency:'USD'}).formatToParts(amount/100n)
    .map(part=>part.type==='fraction'?cents:part.value).join('');
}

export function memberWalletView({request,state,lang,auth,report}){
  let version=0;
  const tr=(ar,en)=>lang()==='ar'?ar:en;
  const link=(label,href)=>{const a=element('a',label);a.href=href;return a;};
  const button=(label,action)=>{const node=element('button',label);node.type='button';node.onclick=action;return node;};

  async function open(root){
    const ticket=++version,owner=state().user?.handle;
    const title=element('h1',tr('محفظتي','My wallet'));
    root.replaceChildren(title);
    if(!owner){
      root.append(button(tr('تسجيل الدخول','Sign in'),auth));
      return;
    }
    const status=element('p',tr('جارٍ تحميل المحفظة…','Loading wallet…'),'muted');
    status.setAttribute('role','status');root.append(status);
    const current=()=>version===ticket&&state().user?.handle===owner;
    let wallet;
    try{wallet=await request('/api/member-wallet');}
    catch(error){
      if(current()){
        status.textContent=tr('تعذّر تحميل المحفظة.','Could not load your wallet.');
        root.append(button(tr('إعادة المحاولة','Try again'),()=>open(root)));
        report(error);
      }
      return;
    }
    if(!current())return;
    status.remove();
    const summary=element('section',null,'panel wallet-summary');
    summary.append(element('h2',tr('أرباح المحتوى','Creator earnings')),
      element('strong',money(wallet.earnings.amountMinor,lang())),
      link(tr('تفاصيل برنامج الأرباح','Creator program details'),'#creator'));
    const ledger=element('section',null,'panel');
    ledger.append(element('h2',tr('آخر الأرباح المسجّلة','Recent earnings')));
    if(wallet.earnings.history.length){
      const list=element('ul',null,'run-list');
      for(const entry of wallet.earnings.history){
        const row=element('li'),period=new Intl.DateTimeFormat(lang(),{month:'long',year:'numeric',timeZone:'UTC'})
          .format(new Date(entry.period+'-01T00:00:00Z'));
        row.append(element('span',period),element('strong',money(entry.amountMinor,lang())));
        list.append(row);
      }
      ledger.append(list);
    }else ledger.append(element('p',tr('بعد تسوية أول شهر مستحق، هتلاقي أرباحك هنا.','Your earnings appear here after your first eligible month is settled.'),'muted'));
    const details=element('details',null,'panel');
    const walletId=element('code',wallet.id);
    walletId.dir='ltr';
    details.append(element('summary',tr('بيانات المحفظة والشبكات','Wallet details and networks')),
      element('p',tr('معرّف محفظتك داخل المنصة','Your platform wallet ID')),walletId,
      element('p',tr('شبكات BNB المخطّط دعمها. الإيداع والتحويل لسه غير متاحين.','Planned BNB networks. Deposits and transfers are currently unavailable.'),'muted'));
    const chains=element('ul');
    for(const network of wallet.networks){
      const environment=network.environment==='mainnet'?tr('الرئيسية','Mainnet'):tr('التجريبية','Testnet');
      chains.append(element('li',environment+' · '+network.symbol+' · Chain ID '+network.chainId));
    }
    details.append(chains);
    root.append(summary,ledger,details);
    if(state().demoWallet)root.append(link(tr('فتح محفظة الرصيد التجريبي','Open demo credit wallet'),'#demo-wallet'));
  }
  return {open,invalidate(){version++;}};
}
