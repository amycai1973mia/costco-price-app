// 2026-12-15 Port Coquitlam #255 真实小票（Amy 2026-12-16 发来）：Tesseract.js 实际认出的原文 → parser.js
// 核对：7 件、3 条折扣（5.00 + 6.00 + 6.00 = TOTAL DISCOUNT(S) 17.00）、环保费/押金挂在 ORGANIC HOMO 下、小计/税/总计
const fs=require('fs'), path=require('path');
const {parseReceipt,dedupeMergeParts}=require('../docs/parser.js');
const dir=path.join(__dirname,'fixtures');
const gold=JSON.parse(fs.readFileSync(path.join(dir,'receipt-2026-12-15-pocomo-gold.json'),'utf8'));
let fail=0; const ok=(c,m)=>{ console.log((c?'PASS ':'FAIL ')+m); if(!c) fail++; };
for(const f of fs.readdirSync(dir).filter(f=>f.startsWith('receipt-2026-12-15-pocomo-tesseract-'))){
  const lines=fs.readFileSync(path.join(dir,f),'utf8').split(/\n/).map(s=>s.trim()).filter(Boolean).map(t=>({text:t,conf:0.8}));
  const r=dedupeMergeParts([parseReceipt(lines)]);
  const prods=r.items.filter(i=>!i.is_discount);
  ok(r.product_count===7 && r.expected_item_count===7 && !r.count_mismatch, f+' 件数 7');
  ok(r.subtotal===136.53 && r.tax===5.04 && r.total===141.57, f+' 小计/税/总计 '+[r.subtotal,r.tax,r.total]);
  ok(r.total_discount===17 && r.discounts_sum===17 && !r.discount_mismatch && r.discount_count===3, f+' 折扣 3 条合计 17.00 = TOTAL DISCOUNT(S)');
  ok(prods.map(p=>p.price).join()===gold.products.map(p=>p.price).join(), f+' 7 件价格 '+prods.map(p=>p.price).join());
  ok(prods.map(p=>p.discount===''?0:Math.abs(p.discount)).join()==='5,6,0,0,6,0,0', f+' 折扣挂在 DOWNY / SCOTTIES / PORK LOIN 下');
  const homo=prods[3]; ok((homo.attached_fees||[]).map(x=>x.amount).join()==='0.07,0.1', f+' 环保费 0.07、押金 0.10 挂在 ORGANIC HOMO 下，不是折扣');
  ok(r.store_code==='255' && r.purchase_date==='2026-12-15', f+' 门店 255 / 日期 2026-12-15');
}
console.log(fail?('FAILED '+fail):'ALL PASS'); process.exit(fail?1:0);
