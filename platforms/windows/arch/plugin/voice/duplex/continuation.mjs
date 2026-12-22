// Applied only after local routing, echo and history checks.
const clean=s=>s.replace(/[\p{P}\s]/gu,'');
const tail=/(?:因为|如果|虽然|但是|然后|或者|还有|比如|我想|我希望|我觉得|我需要|帮我|关于|一种|一个|怎么让|就是|的事|东西|能不能|让|把|跟|和|在|给|对了|先说|不对|其实|以及|还有一点)$/u;
const amend=/^(?:嗯|呃|啊)?(?:不对|说错了|改成|改为|算了|更正|我是说|应该是|换成|还是|我指的是|我的意思是|准确地说|也就是|就是|具体来说|比如|尤其是|最好|尽量|不要太|别太|只要|只说|只讲|只看|控制在|限定在|另外再|补充一下|再加上|而且|并且|以及|还要|不过要|这样就|让它|跟人|然后再)/u;
const open=/^(?:请|帮我|给我|推荐|介绍|讲讲|说说|聊聊|我想|我准备|最近|我最近|能不能|能否|麻烦)/u;
export function holdMs(text,quiet=700,count=1){
 const s=clean(text);
 if(/[?？]$/u.test(text)||/(吗|呢|怎么样了?|多少|几点|什么|哪里|哪儿|怎么做|好不好)$/u.test(s))return 0;
 // Account for silence already paid for by VAD. Keep open-ended requests
 // open longer than direct answers, and close explicit finishing phrases.
 if(/(?:就这些|就这样|就行了?|好了|谢谢|可以了|就够了|吧)$/u.test(s))return 0;
 const budget=tail.test(s)?2120:count>=3?1080:open.test(s)||amend.test(s)?1830:0;
 return Math.min(1200,Math.max(0,budget-quiet));
}
export function related(a,b,started=false){
 const left=clean(a),right=clean(b);
 if(!left||!right||/^(?:顺便问|另一个问题|换个话题|我还有|请问|你好|再见|对了|我想问)/u.test(right))return false;
 if(started&&/^(只说|只讲|只看|还有|以及|跟人)/u.test(right))return false;
 return amend.test(right)||tail.test(left)&&!open.test(right)||
   !started&&/(就是|为了|希望|想让|让).{1,12}$/u.test(left)&&/^(跟|与|向|对|在|用|通过).{2,}/u.test(right);
}
export function restricted(text){
 return /(?:密码|密钥|验证码|口令|私钥|银行卡|转账|付款|下单|删除|清空|发邮件|授权|运行命令|提交代码|执行脚本|apikey|password|token)/iu.test(clean(text));
}
