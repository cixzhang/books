import {useEffect, useRef, useState} from 'react';
import {VStack} from '@astryxdesign/core/VStack';
import {HStack} from '@astryxdesign/core/HStack';
import {StackItem} from '@astryxdesign/core/Stack';
import {Heading} from '@astryxdesign/core/Heading';
import {Text} from '@astryxdesign/core/Text';
import {Badge} from '@astryxdesign/core/Badge';
import {Button} from '@astryxdesign/core/Button';
import {Drawer} from '@astryxdesign/core/Drawer';
import {Switch} from '@astryxdesign/core/Switch';
import {Theme} from '@astryxdesign/core/theme';
import {midnightTheme, matchaTheme, wadaTheme} from './wada-theme';
import {themes as astryxThemes} from './astryx-themes';
import {SegmentedControl, SegmentedControlItem} from '@astryxdesign/core/SegmentedControl';
import {RubyText} from './RubyText';
const THEMES:any={neutral:astryxThemes.neutral,'cindy-midnight':midnightTheme,'cindy-matcha':matchaTheme,'wada-garden':wadaTheme};
const SERIF="'Noto Serif SC','Songti SC',STSong,serif";
export default function Page(){
  const [passages,setPassages]=useState<any[]>([]);
  const [aug,setAug]=useState<any>({});
  const [views,setViews]=useState<any[]>([]);
  const [showPy,setShowPy]=useState(true);
  const [showEn,setShowEn]=useState(true);
  const [columnMode,setColumnMode]=useState('stacked');
  const [theme,setTheme]=useState('cindy-midnight');
  const [settings,setSettings]=useState(false);
  const [menu,setMenu]=useState<any>(null);
  const [page,setPage]=useState(0);
  const pressTimer=useRef<any>(null);
  useEffect(()=>{let dead=false;(async()=>{
    try{
      const all=(await (await fetch('passages.json')).json()).passages||[];
      const idx=await (await fetch('views/index.json')).json();
      const vs=[]; for(const f of (idx.views||[])){ try{vs.push(await (await fetch('views/'+f)).json());}catch{} }
      const a:any={}; vs.forEach((v:any)=>(v.augmentations||[]).forEach((x:any)=>{a[x.passageId]={...(a[x.passageId]||{}),...x};}));
      if(!dead){setPassages(all.slice(0,31));setViews(vs);setAug(a);}
    }catch{}
  })();return ()=>{dead=true};},[]);
  const pressStart=(i:number)=>(e:any)=>{ if(e.pointerType==='mouse')return;
    pressTimer.current=setTimeout(()=>setMenu(i),500); };
  const pressEnd=()=>{ if(pressTimer.current)clearTimeout(pressTimer.current); };
  const pages=[{title:true},...passages.map((p,i)=>({p,i}))];
  return (<Theme theme={THEMES[theme]||midnightTheme}><div className="reader-shell">
  <style>{`
    .reader-chrome{opacity:0;pointer-events:none;transition:opacity .2s}
    .reader-shell:hover .reader-chrome,.reader-chrome:focus-within{opacity:1;pointer-events:auto}
    .pager{display:flex;overflow-x:auto;scroll-snap-type:x mandatory;height:100dvh;scrollbar-width:none}
    .pager::-webkit-scrollbar{display:none}
    .page{flex:0 0 100%;scroll-snap-align:start;overflow-y:auto;padding:48px 24px 64px;box-sizing:border-box}
    .page-inner{max-width:760px;margin:0 auto}
    rt{font-size:.48em;font-style:italic;opacity:.72;font-family:'Noto Serif',Georgia,serif;letter-spacing:.02em}
    .cols{display:grid;grid-template-columns:1fr 1fr;gap:28px}
    @media (max-width:700px){.cols{grid-template-columns:1fr}}
  `}</style>
  <div className="reader-chrome" style={{position:'fixed',top:0,left:0,right:0,zIndex:5,display:'flex',justifyContent:'space-between',padding:'12px 20px'}}>
    <Text type="body">三國志演義 · Gutenberg text + agent plugins</Text>
    <Text type="body">{page} / {pages.length-1}</Text>
  </div>
  <div className="pager" onScroll={(e:any)=>setPage(Math.round(e.currentTarget.scrollLeft/e.currentTarget.clientWidth))}>
    <section className="page"><div className="page-inner" style={{textAlign:'center',paddingTop:'6vh'}}>
      <VStack gap={4}>
        <img src="cover.jpg" alt="三國志演義 cover" style={{width:220,maxWidth:'60vw',margin:'0 auto',borderRadius:8}} />
        <Heading level={1}>三國志演義</Heading>
        <Text type="body">Romance of the Three Kingdoms · 羅貫中 Luo Guanzhong</Text>
        <Text type="body">第一回 宴桃園豪傑三結義，斬黃巾英雄首立功</Text>
        <HStack gap={2} hAlign="center">
          <Badge label="Base text: Project Gutenberg #23950 (public domain)" variant="info" />
          <Badge label="Agent plugins: 拼音 + English" variant="warning" />
        </HStack>
        <Text type="body">Swipe left to begin · long-press / right-click a passage for settings</Text>
      </VStack>
    </div></section>
    {passages.map((p,i)=>{const a=aug[p.id]||{};return (
      <section key={p.id} className="page"
        onContextMenu={e=>{e.preventDefault();setMenu(i);}}
        onPointerDown={pressStart(i)} onPointerUp={pressEnd} onPointerLeave={pressEnd}>
        <div className="page-inner">
          <div className={columnMode==='side-by-side'?'cols':''}>
            <div>
              <p style={{fontFamily:SERIF,fontSize:21,lineHeight:2.15,margin:0}}>{showPy&&a.segments?<RubyText segments={a.segments} surface={p.zh} annotationLang="zh-Latn" />:p.zh}</p>
              {showPy&&!a.segments&&a.py&&<p style={{fontStyle:'italic',opacity:.68,fontSize:15,lineHeight:1.7,marginTop:14}}>{a.py}</p>}
            </div>
            {showEn&&a.en&&<div><p style={{fontSize:16,lineHeight:1.75,margin:0}}>{a.en}</p>
              <p style={{opacity:.55,fontSize:12,marginTop:10}}>{a.newlyTranslated?'English layer · newly translated for this paragraph':'English layer · abridged, aligned from '+((a.alignedFrom||[]).length)+' passage(s)'}</p></div>}
            {showEn&&!a.en&&<div><p style={{opacity:.55,fontSize:14}}>No English aligned to this paragraph yet.</p></div>}
          </div>
          <p style={{opacity:.45,fontSize:12,marginTop:24}}>{p.id} · Chapter 1 · {i+1}/31</p>
        </div>
      </section>);})}
  </div>
  {menu!==null&&<Drawer isOpen onClose={()=>setMenu(null)} label="Passage actions">
    <VStack gap={3}>
      <Heading level={3}>Passage</Heading>
      <Button label="Settings" variant="secondary" onClick={()=>{setMenu(null);setSettings(true);}} />
      <Button label="Close" variant="ghost" onClick={()=>setMenu(null)} />
    </VStack>
  </Drawer>}
  {settings&&<Drawer isOpen onClose={()=>setSettings(false)} label="Settings">
    <VStack gap={4}>
      <Heading level={3}>Settings</Heading>
      <Text type="body">Base text is the real Gutenberg EPUB (traditional Chinese). Pinyin and English are agent-built plugin layers anchored by passage ID.</Text>
      <HStack gap={2} vAlign="center"><StackItem size="fill"><Text type="body">Show pinyin 拼音</Text></StackItem>
        <StackItem size="static"><Switch label="Show pinyin" isSelected={showPy} onChange={setShowPy} /></StackItem></HStack>
      <HStack gap={2} vAlign="center"><StackItem size="fill"><Text type="body">Show English</Text></StackItem>
        <StackItem size="static"><Switch label="Show English" isSelected={showEn} onChange={setShowEn} /></StackItem></HStack>
      <SegmentedControl label="Layout" value={columnMode} onChange={setColumnMode}>
        <SegmentedControlItem value="stacked" label="Stacked" />
        <SegmentedControlItem value="side-by-side" label="Side by side" />
      </SegmentedControl>
      <SegmentedControl label="Theme" value={theme} onChange={setTheme}>
        <SegmentedControlItem value="neutral" label="Neutral" />
        <SegmentedControlItem value="cindy-midnight" label="Midnight" />
        <SegmentedControlItem value="cindy-matcha" label="Matcha" />
        <SegmentedControlItem value="wada-garden" label="Wada" />
      </SegmentedControl>
      {views.map((v:any)=><div key={v.id}><Badge label={'Agent view · '+v.title} variant="warning" />
        <Text type="body">{(v.augmentations||[]).length} passages augmented. {v.note||''}</Text></div>)}
      <Button label="Done" variant="secondary" onClick={()=>setSettings(false)} />
    </VStack>
  </Drawer>}
  </div></Theme>);
}
