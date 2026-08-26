import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DressShop } from '../src/app/shop.js';
import { bindShopActions } from '../src/action-layer/bind.js';
import { createFeatureLab } from '../src/action-layer/scenes.js';

/**
 * THE ACTION LAYER — hcifootprint 2.x bound over the UNTOUCHED shop. These
 * tests run the same code paths the chat brackets trigger, so a green run
 * here is exactly what "[hitl] worked in conversation" claims.
 */

describe('the adapter law — the app never learns about the agent layer', () => {
  it('no file in src/app imports hcifootprint (the adapter is the only coupling)', () => {
    const appDir = join(__dirname, '..', 'src', 'app');
    for (const file of readdirSync(appDir)) {
      const source = readFileSync(join(appDir, file), 'utf8');
      expect(source, `${file} must stay agent-free`).not.toMatch(/from 'hcifootprint'/);
    }
  });
});

describe('[walk] — a batched plan that really operates the app', () => {
  it('runs browse→search→filter→open→add-to-cart and the cart truly fills', async () => {
    const shop = new DressShop();
    const lab = createFeatureLab(shop);
    const scene = await lab.handle('[walk]');
    expect(scene).toBeDefined();
    expect(shop.state.cart.map((dress) => dress.id)).toEqual(['d3']);
    expect(shop.state.page).toBe('product');
    expect(scene!.lines.join('\n')).toContain('✓ step 4 shop.add-to-cart [ran]');
    expect(scene!.lines.join('\n')).toContain('0 → 1 item(s)');
  });

  it('[walk break <reason>] stops mid-route with the reason ON the manifest and later steps never-reached', async () => {
    const shop = new DressShop();
    const lab = createFeatureLab(shop);
    const scene = await lab.handle('[walk break wrong color — I meant blue]');
    const text = scene!.lines.join('\n');
    expect(text).toContain("interrupted by 'user'");
    expect(text).toContain('wrong color — i meant blue');
    expect(text).toContain('[never-reached]');
    // The break landed BEFORE add-to-cart: nothing in the cart.
    expect(shop.state.cart).toEqual([]);
  });

  it('[walk break] without a reason is REFUSED by the library, and the walk completes', async () => {
    const shop = new DressShop();
    const lab = createFeatureLab(shop);
    const scene = await lab.handle('[walk break]');
    const text = scene!.lines.join('\n');
    expect(text).toContain('REFUSED the break');
    expect(text).toContain('a break without a reason leaves the model replanning blind');
    // No interruption armed — the plan ran to the end.
    expect(shop.state.cart.length).toBe(1);
  });

  it('[walk owned] — an agent pre-planning the human-owned step is refused at admission, nothing runs', async () => {
    const shop = new DressShop();
    shop.search('red');
    shop.openDress('d3');
    shop.addToCart();
    const lab = createFeatureLab(shop);
    const scene = await lab.handle('[walk owned]');
    const text = scene!.lines.join('\n');
    expect(text).toContain('admission refused');
    expect(text).toMatch(/may not pre-plan a decision it does not own/);
    expect(shop.state.orders).toEqual([]);
  });
});

describe('[hitl] — the request the chat hands to the person', () => {
  it('offers the sizes from LIVE stock, refuses an unoffered size naming the list, stays open, then settles', async () => {
    const shop = new DressShop();
    const lab = createFeatureLab(shop);
    const scene = await lab.handle('[hitl]');
    const request = scene!.request!;
    const offered = request.snapshot().offered.map((choice) => choice.value);
    // Ground truth: the red dresses in the catalog carry exactly these sizes.
    expect(offered).toEqual(['L', 'M', 'S']);
    expect(request.snapshot().surfaces.map((s) => s.surface)).toEqual([
      'checkout.size-picker',
    ]);

    expect(() => request.answer('XL', 'user')).toThrow(/'L', 'M', 'S'/);
    expect(request.snapshot().state).toBe('open');

    const settled = request.answer('M', 'user');
    expect(settled.state).toBe('answered');
    expect(settled.answer).toBe('M');
  });

  it('[hitl late] quotes a post-terminal answer without adopting it', async () => {
    const shop = new DressShop();
    const lab = createFeatureLab(shop);
    const scene = await lab.handle('[hitl]');
    scene!.request!.answer('M', 'user');
    const late = await lab.handle('[hitl late]');
    const text = late!.lines.join('\n');
    expect(text).toContain("state is still 'answered'");
    expect(text).toContain('lateAnswers');
    expect(scene!.request!.snapshot().answer).toBe('M');
  });
});

describe('[channel gap] — a governed kind nothing collects', () => {
  it('the request opens anyway and the miss is a counted fact', async () => {
    const shop = new DressShop();
    const lab = createFeatureLab(shop);
    const scene = await lab.handle('[channel gap]');
    const text = scene!.lines.join('\n');
    expect(text).toContain('routed to 0 surfaces');
    expect(text).toContain('"kind":"gift.wrap"');
  });
});

describe('the feature-enable bracket', () => {
  it('[lab off] silences every scene except [lab on]', async () => {
    const shop = new DressShop();
    const lab = createFeatureLab(shop);
    await lab.handle('[lab off]');
    const silenced = await lab.handle('[hitl]');
    expect(silenced!.lines.join('\n')).toContain('the feature lab is off');
    await lab.handle('[lab on]');
    const back = await lab.handle('[hitl]');
    expect(back!.request).toBeDefined();
    back!.request!.withdraw('test cleanup');
  });

  it('a non-bracket line is not the lab’s business — it flows to the assistant', async () => {
    const lab = createFeatureLab(new DressShop());
    expect(await lab.handle('do I look good in red?')).toBeUndefined();
  });
});

describe('two shops, two bindings — the adapter holds no globals', () => {
  it('a second live shop binds independently and each walk drives only its own app', async () => {
    const shopA = new DressShop();
    const shopB = new DressShop();
    const labA = createFeatureLab(shopA);
    const labB = createFeatureLab(shopB);
    await labA.handle('[walk]');
    expect(shopA.state.cart.length).toBe(1);
    expect(shopB.state.cart.length).toBe(0);
    await labB.handle('[walk]');
    expect(shopB.state.cart.length).toBe(1);
  });
});

describe('the request desk — settle-by-id for the web adapter', () => {
  it('routes an HTTP-shaped settle to the owned handle; refusals are values, not throws', async () => {
    const shop = new DressShop();
    const lab = createFeatureLab(shop);
    const scene = await lab.handle('[hitl]');
    const id = scene!.request!.ref.requestId;

    expect(lab.desk.list().map((snap) => snap.ref.requestId)).toEqual([id]);

    const wrong = lab.desk.settle({ id, door: 'answer', value: 'XL' });
    expect(wrong.ok).toBe(false);
    if (!wrong.ok) expect(wrong.refused).toMatch(/'L', 'M', 'S'/);
    // The refusal cost nothing — still open, still listed.
    expect(lab.desk.list()).toHaveLength(1);

    const noReason = lab.desk.settle({ id, door: 'decline' });
    expect(noReason.ok).toBe(false);
    if (!noReason.ok) expect(noReason.refused).toMatch(/needs a reason/);

    const right = lab.desk.settle({ id, door: 'answer', value: 'M' });
    expect(right.ok).toBe(true);
    if (right.ok) expect(right.snapshot.answer).toBe('M');
    expect(lab.desk.list()).toHaveLength(0);
  });

  it('an id the desk never opened is refused in its own words — never a guess', () => {
    const lab = createFeatureLab(new DressShop());
    const out = lab.desk.settle({ id: 'request#99', door: 'answer', value: 'M' });
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.refused).toContain('not on this desk');
  });
});
