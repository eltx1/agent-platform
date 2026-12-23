#!/usr/bin/env python3
"""Direct Cloudflare Free model benchmark. Operator verifies Free plan first.
No router fallback, no credentials in args/logs. No customer data.
Usage: printf '%s' "$TOKEN" | python3 chat-direct.py ACCOUNT_ID --remaining-neurons N
"""
import argparse,json,math,re,sys,time,urllib.request,urllib.error
RATES={
'@cf/qwen/qwen3.8-27b':(40909,290909),
'@cf/google/gemma-4-26b-a4b-it':(9091,27273),
'@cf/zai-org/glm-4.7-flash':(5500,36400),
'@cf/openai/gpt-oss-120b':(31818,68182)}
TURNS=[
'افتكر إن المشروع اسمه النورس، وميزانيته 12000 جنيه. هنشتري 3 خدمات سعر الواحدة 1200 جنيه، واشتراك سعره 2500 جنيه. مفيش ضريبة دلوقتي. احسب subtotal, total, remaining بعد الدفع. رجع JSON فقط بالمفاتيح project, subtotal, total, remaining، والأرقام بدون وحدات.',
'غَيّر حاجة واحدة: الاشتراك عليه خصم 20%، والضريبة 14% على الخدمات والاشتراك بعد الخصم. كل شيء تاني زي ما هو. رجع JSON فقط: project, subtotal, tax, total, remaining.',
'هنشتري 4 خدمات بدل 3 بالسعر الأصلي. الاشتراك والخصم والضريبة والميزانية زي آخر رسالة. رجّع JSON فقط: project, subtotal, tax, total, remaining.']
EXPECTED=[
{'project':'النورس','subtotal':6100,'total':6100,'remaining':5900},
{'project':'النورس','subtotal':5600,'tax':784,'total':6384,'remaining':5616},
{'project':'النورس','subtotal':6800,'tax':952,'total':7752,'remaining':4248}]
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args,**kw):return None

def score(text,expected):
    text=text.strip();fence=re.fullmatch(r'```(?:json)?\s*(.*?)\s*```',text,flags=re.S|re.I)
    try:got=json.loads(fence.group(1) if fence else text)
    except (ValueError,TypeError):return 0
    if not isinstance(got,dict):return 0
    return sum(k in got and type(got[k]) is type(v) and got[k]==v for k,v in expected.items())

def extract(payload):
    if not isinstance(payload,dict):return {}
    return payload.get('result') if isinstance(payload.get('result'),dict) else payload

def emit(**x):print(json.dumps(x,ensure_ascii=False),flush=True)

def run(args):
    if not re.fullmatch(r'[a-f0-9]{32}',args.account,re.I):raise SystemExit('STOP invalid account identifier')
    if not 0<args.remaining_neurons<=10000:raise SystemExit('STOP invalid available daily allocation')
    token=sys.stdin.read(4097).strip()
    if not 20<=len(token)<=4096 or any(c.isspace() for c in token):raise SystemExit('STOP invalid token input')
    ceiling=min(args.remaining_neurons,3000)
    used=0
    # no automatic retry, proxy from environment, or redirects
    opener=urllib.request.build_opener(urllib.request.ProxyHandler({}),NoRedirect())
    url=f'https://api.cloudflare.com/client/v4/accounts/{args.account}/ai/v1/chat/completions'
    for model in RATES:
      if args.model and model not in args.model:continue
      messages=[];points=0;possible=sum(len(x) for x in EXPECTED);i,o=RATES[model]
      for n,(prompt,expect) in enumerate(zip(TURNS,EXPECTED),1):
        messages.append({'role':'user','content':prompt})
        body={'model':model,'messages':messages,'max_tokens':1024,'stream':False}
        if model=='@cf/qwen/qwen3.8-27b':body['reasoning_effort']='low'
        # Reserve pessimistic UTF-8 byte bound + formatting overhead, plus max output.
        payload=json.dumps(body,ensure_ascii=False).encode()
        reserve=math.ceil(((len(payload)+256)*i+1024*o)/1e6)
        if used+reserve>ceiling:
          emit(model=model,turn=n,stop='budget preflight',account_neurons_estimate=used);return 2
        request=urllib.request.Request(url,data=payload,headers={'Authorization':'Bearer '+token,'Content-Type':'application/json'},method='POST')
        started=time.monotonic()
        try:
          with opener.open(request,timeout=120) as res:
            raw=res.read(1_048_577)
            if len(raw)>1_048_576:raise ValueError()
            data=extract(json.loads(raw))
        except urllib.error.HTTPError as exc:
          emit(model=model,turn=n,http=exc.code,stop='upstream rejection; no retry');return 2
        except Exception:
          emit(model=model,turn=n,stop='ambiguous upstream consumption; no retry');return 2
        ms=round((time.monotonic()-started)*1000)
        try:
          usage=data['usage'];it=usage.get('prompt_tokens',usage.get('input_tokens'));ot=usage.get('completion_tokens',usage.get('output_tokens'))
          if type(it) is not int or type(ot) is not int or it<0 or ot<0:raise ValueError()
          total=usage.get('total_tokens')
          if type(total) is int and total>it+ot:ot=total-it
          reported_neurons=math.ceil((it*i+ot*o)/1e6)
          used+=max(reserve,reported_neurons) # conservative reservation retained
          choice=data['choices'][0];finish=choice.get('finish_reason');msg=choice['message'];content=msg.get('content') or ''
          if not isinstance(content,str):raise ValueError()
        except Exception:
          emit(model=model,turn=n,stop='missing usage or invalid response; no retry');return 2
        got=score(content,expect);points+=got
        emit(model=model,turn=n,score=got,out_of=len(expect),ms=ms,prompt_tokens=it,completion_tokens=ot,
             finish=finish,nonempty=bool(content.strip()),account_neurons_reserved=used)
        if used>ceiling:emit(stop='budget exceeded; no retry');return 2
        if not content.strip() or finish=='length':break
        messages.append({'role':'assistant','content':content})
      emit(model=model,score=points,out_of=possible,passed=points==possible)
    emit(completed=True,account_neurons_reserved=used,chat_ceiling=ceiling)
    return 0

def main():
    p=argparse.ArgumentParser();p.add_argument('account',nargs='?');p.add_argument('--remaining-neurons',type=int,default=0)
    p.add_argument('--model',action='append',choices=list(RATES));p.add_argument('--selftest',action='store_true')
    args=p.parse_args()
    if args.selftest:
      assert score(json.dumps(EXPECTED[2]),EXPECTED[2])==5
      assert score('{}',EXPECTED[2])==0
      assert score('nonsense',EXPECTED[2])==0
      assert score(json.dumps({**EXPECTED[2],'tax':'952'}),EXPECTED[2])==4
      assert score(json.dumps({**EXPECTED[2],'tax':True}),EXPECTED[2])==4
      print('PASS 5 offline scoring tests; no network used')
      return 0
    if not args.account:p.error('ACCOUNT_ID required')
    return run(args)
if __name__=='__main__':sys.exit(main())
