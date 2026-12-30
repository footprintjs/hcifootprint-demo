/**
 * The panel of the one list: who has done what, the newest on top, and what the talk has cost. One job: show it.
 * It only reads. What comes from the app is written as text, never as HTML.
 *
 * Note on the inline <script>: like in page.ts, it joins strings and has no template interpolation.
 */
import type { StepRow, Trail } from 'foottrailjs';

const LATEST = 40;

/** Words for what happens beside the shop's own actions. */
const WORDS: Readonly<Record<string, string>> = { joined: 'Open the shop', navigation: 'Go to a page' };

/** Which page, or what was sent along. Not beside a yes: the question did not hold it, so nobody has said yes to it. */
function sentWith({ action, about, input, approved }: StepRow): string {
  if (action === 'navigation') return (about as { readonly page: string }).page;
  const { payload } = (input ?? {}) as { payload?: unknown };
  return approved === undefined && typeof payload === 'object' ? Object.values(payload ?? {}).join(', ') : '';
}

/** The latest steps of the list, as the panel shows them. */
export const happenedIn = (trail: Pick<Trail, 'steps'>) =>
  trail.steps().slice(-LATEST).map((step) => ({
    what: step.does ?? WORDS[step.action] ?? step.action,
    with: sentWith(step),
    by: step.by.kind,
    approvedBy: step.approved?.kind,
    ended: step.ended,
  }));

const PANEL = /* html */ `
<style>
  body{padding-left:290px}
  .record{position:fixed;left:0;top:0;bottom:0;width:290px;display:flex;flex-direction:column;background:var(--card);border-right:1px solid var(--line);font-size:13px}
  .record .top{display:flex;justify-content:space-between;align-items:center;height:64px;padding:0 16px;border-bottom:1px solid var(--line)}
  .record .top span{color:var(--muted)}
  .record ol{list-style:none;margin:0;padding:10px 16px;overflow:auto}
  @media(max-width:900px){body{padding-left:0}.record{position:static;width:auto;border:0}}
  .record li{display:flex;gap:9px;align-items:baseline;padding:4px 0}
  .record li i{flex:none;width:44px;text-align:center;border-radius:999px;font:600 11px/18px var(--sans);background:#efe7e0;color:var(--muted)}
  .record .by-user i{background:var(--wine);color:#fff}
  .record .by-agent i{background:#1f8a54;color:#fff}
  .record li em{color:var(--muted)}
</style>
<div class="record"><div class="top"><b>What has happened</b><span id="spent"></span></div><ol id="happened"></ol></div>
<script>
(function(){
  var WHO={user:'You',agent:'AI',system:'App'};
  function line(step){
    var row=el('li','by-'+step.by), text=el('span',null,step.what+(step['with']?': '+step['with']:''));
    row.appendChild(el('i',null,WHO[step.by]||'?')); row.appendChild(text);
    if(step.approvedBy==='user') text.appendChild(el('em',null,' — you said yes'));
    if(step.ended!=='done') text.appendChild(el('em',null,' — '+step.ended));
    return row;
  }
  async function show(){
    try{
      var now=await (await fetch('/api/view')).json(), list=$('happened');
      list.textContent=''; now.happened.slice().reverse().forEach(function(step){ list.appendChild(line(step)); });
      $('spent').textContent='$'+now.cost.spent.toFixed(4)+' of $'+now.cost.most;
    }catch(e){}
  }
  $('msub').textContent='Claude Haiku 5.5, on the one list';
  setInterval(show,1000); show();
})();
</script>`;

export const withRecord = (page: string): string => page.replace('</body>', () => `${PANEL}\n</body>`);
