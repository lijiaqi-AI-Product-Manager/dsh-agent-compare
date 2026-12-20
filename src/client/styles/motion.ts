export const WHALE_MOTION = `@keyframes ac-whale-bob{50%{transform:translateY(-6px) rotate(-1.4deg)}}
@keyframes ac-whale-shadow-bob{50%{transform:scale(.84,.78);opacity:.38}}
@keyframes ac-whale-shadow-jiggle{25%{transform:scale(1.12,.92);opacity:.72}55%{transform:scale(.76,.7);opacity:.3}80%{transform:scale(1.03,.96)}}
@keyframes ac-whale-shadow-spin{0%{transform:scale(1);opacity:.55}35%{transform:scale(.62,.58);opacity:.22}70%{transform:scale(.86,.8);opacity:.38}100%{transform:scale(1);opacity:.55}}
@keyframes ac-whale-orbit{from{transform:rotateX(70deg) rotateZ(0deg)}to{transform:rotateX(70deg) rotateZ(360deg)}}
@keyframes ac-whale-halo-breathe{50%{transform:scale(1.08);opacity:.85}}
@keyframes ac-whale-drift{to{transform:translateX(var(--ac-p))}}
@keyframes ac-whale-rise{0%{opacity:0;transform:translateY(0)}20%{opacity:.75}100%{opacity:0;transform:translateY(-2.6px)}}
@keyframes ac-whale-trace{to{stroke-dashoffset:-100}}
@keyframes ac-whale-trace-head{from{stroke-dashoffset:-19.8}to{stroke-dashoffset:-119.8}}
@keyframes ac-whale-flash{30%{opacity:.9}100%{opacity:0}}
@keyframes ac-whale-jiggle{25%{transform:scale(1.08,.9) translateY(3px)}55%{transform:scale(.95,1.07) translateY(-8px) rotate(-3deg)}80%{transform:scale(1.02,.98)}}
@keyframes ac-whale-puff{0%{opacity:0;transform:translateY(1.4px) scale(.4)}35%{opacity:1}100%{opacity:0;transform:translateY(-2.6px) scale(1.15)}}
@keyframes ac-whale-say{0%{opacity:0;transform:translateY(6px) scale(.8)}12%{opacity:1;transform:scale(1.06)}20%{transform:none}85%{opacity:1}100%{opacity:0;transform:translateY(-4px)}}
@keyframes ac-whale-think{0%{opacity:0;transform:translateY(8px) scale(.86)}12%{opacity:1;transform:none}80%{opacity:1;transform:translateY(-3px)}100%{opacity:0;transform:translateY(-10px) scale(.97)}}
@keyframes ac-whale-ripple{from{opacity:.9;transform:scale(.4)}to{opacity:0;transform:scale(1.6)}}
@keyframes ac-whale-spin{0%{transform:none}35%{transform:translateY(-16px) rotate(-190deg) scale(1.05)}70%{transform:translateY(-8px) rotate(-340deg)}100%{transform:rotate(-360deg)}}
@keyframes ac-whale-dizzy{0%,100%{transform:none}20%{transform:rotate(9deg)}40%{transform:rotate(-8deg)}60%{transform:rotate(6deg)}80%{transform:rotate(-4deg)}}
@keyframes ac-whale-pop{0%{opacity:0;transform:translate(0,0) scale(.4)}20%{opacity:1}100%{opacity:0;transform:translate(var(--x),-90px) scale(1.1)}}
/* crisper controls: real buttons are rounded rectangles; chips, tabs and toggles stay pills */
.ac-root .ac-btn{border-radius:10px}
.ac-root{--ac-p-shadow:inset 0 0 0 1px var(--ac-v-ink);--ac-p-shadow-hover:inset 0 0 0 1px var(--ac-v-ink);--ac-p-bg:transparent}
.ac-btn.primary::before{display:none}
`

export const UI_MOTION = `
@keyframes ac-stage-light{50%{opacity:.35;transform:translateY(-1px)}}
@keyframes ac-expression{35%{transform:translateY(-2px) scale(1.09)}}
@media(prefers-reduced-motion:no-preference){
 .ac-root .ac-stage-dots i,.ac-root .ac-whale-face[data-face=thought] circle{animation:ac-stage-light 1.4s ease-in-out infinite}
 .ac-root .ac-stage-dots i:nth-child(2),.ac-root .ac-whale-face circle:nth-child(2){animation-delay:.15s}
 .ac-root .ac-stage-dots i:nth-child(3),.ac-root .ac-whale-face circle:nth-child(3){animation-delay:.3s}
 .ac-root .ac-whale-face:is([data-face=lamp],[data-face=stars],[data-face=hearts],[data-face=tear]){animation:ac-expression var(--ac-d-ceremony) ease-out}
}
.ac-root[data-page-hidden] *, .ac-root[data-page-hidden] *::before,.ac-root[data-page-hidden] *::after{animation-play-state:paused!important}
@keyframes ac-land-seal{from{transform:scale(1.24) rotate(-16deg);opacity:0}70%{transform:scale(.97) rotate(-9deg)}to{transform:rotate(-9deg);opacity:1}}
@keyframes ac-unmask{from{transform:translateX(0)}to{transform:translateX(102%)}}
@media(prefers-reduced-motion:no-preference){
 .ac-root .ac-revealing .ac-seal{animation:ac-land-seal .42s var(--ac-v-out)}
 .ac-root .ac-strategy[data-unmask=true]{position:relative;overflow:hidden}
 .ac-root .ac-strategy[data-unmask=true]::after{content:"";position:absolute;inset:0;background:var(--ac-glass-solid);animation:ac-unmask .6s steps(10,end) forwards;pointer-events:none}
 .ac-root .ac-reason-check{animation:ac-expression .22s ease-out}
}
@keyframes ac-success-wave{from{opacity:1;transform:scale(.8)}to{opacity:0;transform:scale(4)}}
@keyframes ac-success-bit{from{opacity:1;transform:translate(0,0)}to{opacity:0;transform:translate(var(--ac-x),var(--ac-y)) rotate(100deg)}}
@media(prefers-reduced-motion:reduce){.ac-root .ac-adoption-splash{display:none}}
@media(prefers-reduced-motion:no-preference){.ac-root .ac-style-sample{animation:ac-style-in var(--ac-d-action,180ms) backwards}}
@keyframes ac-style-in{from{transform:translateY(2px);opacity:.55}to{transform:translateY(0);opacity:1}}
@media(prefers-reduced-motion:no-preference){
 .ac-root .ac-whale-halo{animation:ac-whale-halo-breathe 4.2s ease-in-out infinite}
 .ac-root .ac-whale-orbit{animation:ac-whale-orbit 14s linear infinite}
 .ac-root .ac-whale-stage:not(.asleep):not(.poked) .ac-whale-shadow{animation:ac-whale-shadow-bob 3.6s ease-in-out infinite}
 .ac-root .ac-whale-stage.poked .ac-whale-shadow{animation:ac-whale-shadow-jiggle .65s var(--ac-v-out)}
 .ac-root .ac-whale-stage.spin .ac-whale-shadow{animation:ac-whale-shadow-spin .9s var(--ac-v-out)}
 .ac-root .ac-grid>.ac-card:not(.ac-card-excluded){transition:transform .22s var(--ac-v-out),box-shadow .24s var(--ac-v-out)}
}
@media(prefers-reduced-motion:reduce){
 .ac-root .ac-whale-orbit,.ac-root .ac-whale-halo{animation:none!important}
 .ac-root .ac-card::before{transition:none!important}
 .ac-root .ac-card::after{transition:none!important;display:none!important}
}
@media(forced-colors:active){
 .ac-root .ac-whale-orbit,.ac-root .ac-whale-halo,.ac-root .ac-whale-shadow{display:none!important}
}
`
