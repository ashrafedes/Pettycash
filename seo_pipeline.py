# -*- coding: utf-8 -*-
"""SEO pipeline: prune duplicate articles, expand keepers, rebuild blog grids,
filter articles-data.js, emit render.yaml redirects."""
import json, re, os, html

ROOT = os.path.dirname(os.path.abspath(__file__))
J = os.path.join

clusters = json.load(open(J(ROOT,'reports/article_clusters.json'),encoding='utf-8'))
expansions = json.load(open(J(ROOT,'article_expansions.json'),encoding='utf-8'))
KEEP = set(s.replace('.html','') for s in clusters['keep'])
PRUNE = set(s.replace('.html','') for s in clusters['prune'])

# ---------- load articles-data ----------
raw = open(J(ROOT,'js/articles-data.js'),encoding='utf-8').read()
m = re.search(r'export const articles = (\[.*\]);?\s*$', raw, re.S)
arts = json.loads(m.group(1))
by_slug = {a['slug']: a for a in arts}
kept = [a for a in arts if a['slug'] in KEEP]
print(f"articles-data: {len(arts)} -> {len(kept)} kept")
open(J(ROOT,'js/articles-data.js'),'w',encoding='utf-8').write(
    '// Auto-generated from Firestore blog_articles\nexport const articles = ' +
    json.dumps(kept, ensure_ascii=False, indent=2) + ';\n')

# ---------- related articles (keyword overlap) ----------
def kw(a):
    t=(a.get('translations') or {}).get('en',{})
    return set(k.lower() for k in t.get('keywords',[])) | set(a['slug'].split('-'))
def related(slug,n=4):
    base=kw(by_slug[slug]); scored=[]
    for a in kept:
        if a['slug']==slug: continue
        scored.append((len(base & kw(a)), a['slug']))
    scored.sort(key=lambda x:-x[0])
    return [s for _,s in scored[:n]]

# ---------- tool mapping ----------
TOOL_MAP=[
 (['voucher'], 'tools/petty-cash-voucher-generator.html', 'Petty Cash Voucher Generator'),
 (['receipt'], 'tools/receipt-generator.html', 'Receipt Generator'),
 (['saudi','vat','arabia'], 'tools/vat-calculator.html', 'Saudi VAT Calculator'),
 (['saudi','invoice'], 'tools/saudi-invoice-generator.html', 'Saudi Invoice Generator'),
 (['policy'], 'tools/expense-policy-generator.html', 'Expense Policy Generator'),
 (['limit','balance','float','set-employee'], 'tools/petty-cash-limit-calculator.html', 'Petty Cash Limit Calculator'),
 (['count','audit','cash','reconcil'], 'tools/cash-count-sheet.html', 'Cash Count Sheet'),
 (['budget','cost','plan','report'], 'tools/budget-vs-actual-report.html', 'Budget vs Actual Report'),
 (['approv','workflow','submit','fast'], 'tools/approval-workflow-builder.html', 'Approval Workflow Builder'),
 (['pdf','merge'], 'pdf-tools/merge-pdf.html', 'Merge PDF'),
 (['template'], 'templates/petty-cash-policy-pdf.html', 'Petty Cash Policy Template'),
 (['excel','track','manage'], 'templates/expense-tracker-excel.html', 'Expense Tracker Excel Template'),
 (['phone','mobile','pwa','install','android','app'], 'ai/', 'AI Center'),
 (['pdf'], 'pdf-tools/', 'Free PDF Tools'),
]
DEFAULT_TOOLS=[('tools/petty-cash-voucher-generator.html','Petty Cash Voucher Generator'),
               ('tools/cash-count-sheet.html','Cash Count Sheet'),
               ('tools/vat-calculator.html','Saudi VAT Calculator')]
def tools_for(slug,lang='en'):
    toks=slug.split('-'); out=[]
    for keys,path,label in TOOL_MAP:
        if any(k in toks or k in slug for k in keys):
            out.append((path,label))
        if len(out)>=3: break
    for d in DEFAULT_TOOLS:
        if len(out)>=3: break
        if d not in out: out.append(d)
    return out[:3]

AR_TOOL_LABELS={
 'tools/petty-cash-voucher-generator.html':'مولّد سندات العهدة',
 'tools/receipt-generator.html':'مولّد الإيصالات',
 'tools/vat-calculator.html':'حاسبة ضريبة القيمة المضافة',
 'tools/saudi-invoice-generator.html':'مولّد الفواتير السعودية',
 'tools/expense-policy-generator.html':'مولّد سياسة المصروفات',
 'tools/petty-cash-limit-calculator.html':'حاسبة حد العهدة',
 'tools/cash-count-sheet.html':'نموذج جرد النقدية',
 'tools/budget-vs-actual-report.html':'تقرير الميزانية مقابل الفعلي',
 'tools/approval-workflow-builder.html':'منشئ سير الموافقات',
 'pdf-tools/merge-pdf.html':'دمج ملفات PDF',
 'templates/petty-cash-policy-pdf.html':'نموذج سياسة العهدة PDF',
 'templates/expense-tracker-excel.html':'نموذج إكسل لتتبع المصروفات',
 'ai/':'مركز الذكاء الاصطناعي',
 'pdf-tools/':'أدوات PDF المجانية'}

def esc(s): return html.escape(s, quote=True)

# ---------- expansion HTML (EN) ----------
def expansion_html(slug):
    ex=expansions.get(slug)
    if not ex: return '', None
    p=[]
    p.append(f'<h2>Putting it into practice</h2>\n<p>{ex["intro"]}</p>')
    p.append('<h2>Step-by-step checklist</h2>\n<ol>' + ''.join(
        f'<li><strong>{esc(s["h"])}.</strong> {s["p"]}</li>' for s in ex['steps']) + '</ol>')
    t=ex['table']
    rows=''.join('<tr>'+''.join(f'<td>{esc(c)}</td>' for c in r)+'</tr>' for r in t['rows'])
    head=''.join(f'<th>{esc(c)}</th>' for c in t['head'])
    p.append(f'<h2>{esc(t["caption"])}</h2>\n<div class="overflow-x-auto"><table><thead><tr>{head}</tr></thead><tbody>{rows}</tbody></table></div>')
    p.append('<h2>Practical tips</h2>\n<ul>'+''.join(f'<li>{tip}</li>' for tip in ex['tips'])+'</ul>')
    faq_items=''.join(f'<h3>{esc(f["q"])}</h3>\n<p>{f["a"]}</p>' for f in ex['faq'])
    p.append(f'<h2>Frequently asked questions</h2>\n{faq_items}')
    faq_schema={"@context":"https://schema.org","@type":"FAQPage",
        "mainEntity":[{"@type":"Question","name":f["q"],"acceptedAnswer":{"@type":"Answer","text":f["a"]}} for f in ex['faq']]}
    return '\n'.join(p), faq_schema

def related_html(slug,lang='en'):
    rels=related(slug)
    lis=''.join(
        f'<li><a href="./{s}" class="text-blue-600 hover:underline">{esc(by_slug[s]["translations"][lang if lang in by_slug[s].get("translations",{}) else "en"]["title"])}</a></li>'
        for s in rels)
    tl=tools_for(slug)
    tlis=''.join(f'<li><a href="/{lang}/{p}" class="text-blue-600 hover:underline">{esc(l if lang=="en" else AR_TOOL_LABELS.get(p,l))}</a></li>' for p,l in tl)
    if lang=='en':
        return f'''<section class="py-8 bg-slate-50 border-t border-slate-200">
      <div class="max-w-3xl mx-auto px-4 sm:px-6 grid sm:grid-cols-2 gap-8">
        <div><h2 class="text-lg font-bold text-slate-900 mb-3">Related articles</h2><ul class="space-y-2">{lis}</ul></div>
        <div><h2 class="text-lg font-bold text-slate-900 mb-3">Free tools for this</h2><ul class="space-y-2">{tlis}</ul></div>
      </div>
    </section>'''
    return f'''<section class="py-8 bg-slate-50 border-t border-slate-200">
      <div class="max-w-3xl mx-auto px-4 sm:px-6 grid sm:grid-cols-2 gap-8">
        <div><h2 class="text-lg font-bold text-slate-900 mb-3">مقالات ذات صلة</h2><ul class="space-y-2">{lis}</ul></div>
        <div><h2 class="text-lg font-bold text-slate-900 mb-3">أدوات مجانية</h2><ul class="space-y-2">{tlis}</ul></div>
      </div>
    </section>'''

# ---------- transform kept article files ----------
def inject_before_close(h, marker_id, payload):
    """insert payload before the closing </div> of element whose id=marker_id"""
    i=h.find(f'id="{marker_id}"')
    if i<0: return h, False
    # find the closing '</div>' at 8-space indent that ends this block (convention in these files)
    j=h.find('\n        </div>', i)
    if j<0:
        j=h.find('</section>', i)
        if j<0: return h, False
        return h[:j]+payload+'\n'+h[j:], True
    return h[:j]+payload+'\n'+h[j:], True

stats={'en_expanded':0,'en_nodata':0,'ar':0,'faq':0}
for slug in sorted(KEEP):
    for lang in ('en','ar'):
        fp=J(ROOT,lang,'articles',slug+'.html')
        if not os.path.exists(fp): continue
        h=open(fp,encoding='utf-8').read()
        if 'Related articles' in h or 'مقالات ذات صلة' in h: continue  # already done
        if lang=='en':
            exp,faq_schema=expansion_html(slug)
            if exp:
                h,ok=inject_before_close(h,'article-content',exp)
                if ok: stats['en_expanded']+=1
                else: stats['en_nodata']+=1
                if faq_schema and 'FAQPage' not in h:
                    h=h.replace('</head>', '  <script type="application/ld+json">\n'+json.dumps(faq_schema,ensure_ascii=False)+'\n  </script>\n</head>')
                    stats['faq']+=1
        else:
            ex=expansions.get(slug)
            if ex and ex.get('ar_note') and 'ar_note' not in h:
                note=f'<h2>الخلاصة العملية</h2>\n<p>{ex["ar_note"]}</p>'
                h,_=inject_before_close(h,'article-content',note)
                stats['ar']+=1
        # related + tools before </main>
        h=h.replace('  </main>', related_html(slug,lang)+'\n  </main>',1)
        open(fp,'w',encoding='utf-8').write(h)
print(stats)

# ---------- delete pruned files ----------
removed=0
for slug in PRUNE:
    for lang in ('en','ar'):
        fp=J(ROOT,lang,'articles',slug+'.html')
        if os.path.exists(fp): os.remove(fp); removed+=1
print('deleted files:',removed)

# ---------- rebuild blog grids ----------
def card(a,lang):
    t=a.get('translations',{}).get(lang) or a.get('translations',{}).get('en',{})
    tags=''.join(f'<span class="text-xs bg-slate-100 text-slate-600 px-2 py-1 rounded-full">#{esc(k)}</span>' for k in t.get('keywords',[])[:4])
    img=a.get('image','/images/article-placeholder.svg')
    return f'''    <a href="./articles/{a["slug"]}" class="group block bg-white border border-slate-200 rounded-2xl overflow-hidden hover:shadow-lg transition-shadow">
      <div class="h-48 overflow-hidden bg-slate-100"><img src="{esc(img)}" alt="{esc(t.get("title",""))}" class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500" loading="lazy" width="400" height="192"></div>
      <div class="p-6">
        <h3 class="font-bold text-slate-900 mb-2 line-clamp-2 group-hover:text-blue-600 transition-colors">{esc(t.get("title",""))}</h3>
        <p class="text-sm text-slate-500 line-clamp-3 mb-4">{esc(t.get("summary",""))}</p>
        <div class="flex flex-wrap gap-2 mb-4">{tags}</div>
      </div>
    </a>'''

kept_sorted=sorted(kept,key=lambda a:a.get('date',''),reverse=True)
for lang in ('en','ar'):
    fp=J(ROOT,lang,'blog.html')
    h=open(fp,encoding='utf-8').read()
    i=h.find('id="blog-grid"')
    j=h.find('>',i)+1
    # find closing of grid div: the next '</div>' at same indentation level after cards
    k=h.find('\n        </div>',j)
    if k<0: print('blog grid close not found',lang); continue
    h=h[:j]+'\n'+'\n'.join(card(a,lang) for a in kept_sorted)+'\n'+h[k:]
    open(fp,'w',encoding='utf-8').write(h)
    print('blog rebuilt',lang,len(kept_sorted))

# ---------- render.yaml redirects ----------
ry=open(J(ROOT,'render.yaml'),encoding='utf-8').read()
red_to={s.replace('.html',''):t.replace('.html','') for s,t in clusters['redirect_to'].items()}
lines=['      # 301 redirects: pruned duplicate articles -> kept canonical article']
for slug in sorted(PRUNE):
    tgt=red_to.get(slug)
    for lang in ('en','ar'):
        if tgt:
            lines+=['      - type: redirect',f'        source: /{lang}/articles/{slug}',
                    f'        destination: /{lang}/articles/{tgt}']
        else:
            lines+=['      - type: redirect',f'        source: /{lang}/articles/{slug}',
                    f'        destination: /{lang}/blog.html']
marker='    headers:'
ry=ry.replace(marker,'\n'.join(lines)+'\n'+marker,1)
open(J(ROOT,'render.yaml'),'w',encoding='utf-8').write(ry)
print('render.yaml redirects added:',2*len(PRUNE))
