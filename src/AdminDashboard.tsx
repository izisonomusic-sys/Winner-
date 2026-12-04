import { useEffect, useState } from 'react';
import { Activity, BarChart3, CalendarDays, CircleDollarSign, CreditCard, Image as ImageIcon, RefreshCw, Server, Users, Wallet, Zap } from 'lucide-react';
import { supabase } from './lib/supabase';

type DashboardData = {
  period_days:number; kpis:Record<string,number>; daily:any[]; providers:any[];
  recent_generations:any[]; recent_payments:any[]; recent_users:any[]; subscriptions:any[];
};

const fmt=(n:number)=>new Intl.NumberFormat('fr-FR').format(Number(n||0));
const date=(v:string)=>v?new Date(v).toLocaleString('fr-FR',{dateStyle:'short',timeStyle:'short'}):'—';
const statusClass=(s:string)=>s==='succeeded'||s==='active'?'ok':s==='failed'||s==='disabled'?'bad':'pending';

export default function AdminDashboard(){
  const [days,setDays]=useState(7);
  const [data,setData]=useState<DashboardData|null>(null);
  const [busy,setBusy]=useState(true);
  const [error,setError]=useState('');
  const [tab,setTab]=useState('overview');
  const load=async(period=days)=>{
    if(!supabase)return;
    setBusy(true);setError('');
    const {data:result,error:err}=await supabase.rpc('winner_admin_dashboard',{p_days:period});
    if(err){setError(err.message);setData(null);}else setData(result as DashboardData);
    setBusy(false);
  };
  useEffect(()=>{load(days);},[days]);
  const k=data?.kpis||{};
  const daily=data?.daily||[];
  const maxGen=Math.max(1,...daily.map(x=>Number(x.generations||0)));
  const maxSignups=Math.max(1,...daily.map(x=>Number(x.signups||0)));
  const maxRevenue=Math.max(1,...daily.map(x=>Number(x.revenue_xof||0)));
  const tabs=[['overview','Vue générale'],['generations','Générations'],['payments','Paiements'],['users','Comptes'],['providers','Fournisseurs']];
  return <section className="admin-dashboard">
    <div className="admin-heading"><div><span className="eyebrow">CENTRE DE CONTRÔLE</span><h2>Administration WINNER</h2><p>Activité, revenus, créations, utilisateurs et fournisseurs IA.</p></div><div className="admin-tools"><div className="admin-period"><button className={days===7?'selected':''} onClick={()=>setDays(7)}>7 jours</button><button className={days===30?'selected':''} onClick={()=>setDays(30)}>30 jours</button></div><button className="btn-outline" onClick={()=>load()} disabled={busy}><RefreshCw size={15}/> Actualiser</button></div></div>
    {error&&<div className="admin-error">Chargement impossible : {error}</div>}
    {busy&&!data?<div className="empty-state"><Activity/><p>Chargement des indicateurs…</p></div>:data&&<>
      <div className="admin-kpi-grid">
        <article><span><Users/> Comptes</span><strong>{fmt(k.users_total)}</strong><small>+{fmt(k.users_new)} sur {days} jours</small></article>
        <article><span><CircleDollarSign/> Revenus confirmés</span><strong>{fmt(k.revenue_total_xof)} F</strong><small>{fmt(k.revenue_period_xof)} F sur {days} jours</small></article>
        <article><span><Activity/> Générations</span><strong>{fmt(k.generations_total)}</strong><small>{fmt(k.generations_period)} sur {days} jours</small></article>
        <article><span><Zap/> Crédits consommés</span><strong>{fmt(k.credits_spent_total)}</strong><small>{fmt(k.credits_spent_period)} sur {days} jours</small></article>
        <article><span><CreditCard/> Abonnements actifs</span><strong>{fmt(k.subscriptions_active)}</strong><small>{fmt(k.payments_pending)} paiements en attente</small></article>
        <article><span><Wallet/> Crédits en circulation</span><strong>{fmt(k.wallet_credits_total)}</strong><small>Solde cumulé des portefeuilles</small></article>
        <article><span><Server/> Fournisseurs actifs</span><strong>{fmt(k.providers_active)} / {fmt(k.providers_total)}</strong><small>Connecteurs IA enregistrés</small></article>
        <article><span><ImageIcon/> Images / vidéos</span><strong>{fmt(k.images_total)} / {fmt(k.videos_total)}</strong><small>{fmt(k.music_total)} musiques · {fmt(k.audio_total)} audios</small></article>
      </div>
      <nav className="admin-section-tabs">{tabs.map(([id,label])=><button key={id} className={tab===id?'selected':''} onClick={()=>setTab(id)}>{label}</button>)}</nav>
      {tab==='overview'&&<>
        <div className="admin-charts-grid">
          <article className="admin-panel"><header><div><h3>Activité quotidienne</h3><p>Inscriptions et générations · {days} jours</p></div><CalendarDays/></header><div className="admin-bars">{daily.map(d=><div className="admin-bar-day" key={d.day}><div className="admin-bar-pair"><i style={{height:Math.max(3,Number(d.signups||0)/maxSignups*100)+'%'}}/><i style={{height:Math.max(3,Number(d.generations||0)/maxGen*100)+'%'}}/></div><small>{new Date(d.day).toLocaleDateString('fr-FR',{day:'2-digit',month:'2-digit'})}</small><b>{fmt(d.generations)}</b></div>)}</div><div className="admin-legend"><span>Inscriptions</span><span>Générations</span></div></article>
          <article className="admin-panel"><header><div><h3>Revenus par jour</h3><p>Paiements confirmés en FCFA</p></div><CircleDollarSign/></header><div className="admin-revenue-list">{daily.map(d=><div key={d.day}><span>{new Date(d.day).toLocaleDateString('fr-FR',{day:'2-digit',month:'short'})}</span><div><i style={{width:Math.max(1,Number(d.revenue_xof||0)/maxRevenue*100)+'%'}}/></div><b>{fmt(d.revenue_xof)} F</b></div>)}</div></article>
        </div>
        <article className="admin-panel"><header><div><h3>Calendrier d’activité</h3><p>Vue par jour des créations, inscriptions et crédits consommés</p></div><CalendarDays/></header><div className="admin-calendar">{daily.map(d=><div key={d.day}><b>{new Date(d.day).toLocaleDateString('fr-FR',{weekday:'short',day:'2-digit',month:'short'})}</b><span>{fmt(d.generations)} créations</span><span>{fmt(d.signups)} inscriptions</span><strong>{fmt(d.credits_spent)} crédits</strong></div>)}</div></article>
        <div className="admin-two-panels"><article className="admin-panel"><header><div><h3>Dernières générations</h3><p>Créations récentes</p></div><button onClick={()=>setTab('generations')}>Tout voir</button></header>{data.recent_generations.slice(0,6).map(x=><div className="admin-list-row" key={x.id}><div><b>{x.model||x.modality||'Génération'}</b><small>{x.email||x.user_id} · {date(x.created_at)}</small></div><span className={'admin-status '+statusClass(x.status)}>{x.status}</span><strong>{fmt(x.credits)} cr</strong></div>)}</article><article className="admin-panel"><header><div><h3>Derniers paiements</h3><p>Transactions récentes</p></div><button onClick={()=>setTab('payments')}>Tout voir</button></header>{data.recent_payments.slice(0,6).map(x=><div className="admin-list-row" key={x.id}><div><b>{x.email||'Compte client'}</b><small>{x.provider} · {date(x.created_at)}</small></div><span className={'admin-status '+statusClass(x.status)}>{x.status}</span><strong>{fmt(x.amount_minor)} F</strong></div>)}</article></div>
      </>}
      {tab==='generations'&&<article className="admin-panel"><header><div><h3>Suivi des générations</h3><p>Images, vidéos, musiques et voix</p></div><Activity/></header>{data.recent_generations.map(x=><div className="admin-list-row" key={x.id}><div><b>{x.model||x.modality} · {x.modality}</b><small>{x.email||x.user_id} · {date(x.created_at)}{x.error?' · '+x.error:''}</small></div><span className={'admin-status '+statusClass(x.status)}>{x.status}</span><strong>{fmt(x.credits)} crédits</strong></div>)}</article>}
      {tab==='payments'&&<article className="admin-panel"><header><div><h3>Paiements et revenus</h3><p>Encaissements et transactions</p></div><CreditCard/></header><p className="admin-inline-stats">Revenus : <b>{fmt(k.revenue_total_xof)} FCFA</b> · En attente : <b>{fmt(k.payments_pending)}</b> · Échoués : <b>{fmt(k.payments_failed)}</b></p>{data.recent_payments.map(x=><div className="admin-list-row" key={x.id}><div><b>{x.email||'Compte client'}</b><small>{x.purpose} · {x.provider} · {date(x.created_at)}</small></div><span className={'admin-status '+statusClass(x.status)}>{x.status}</span><strong>{fmt(x.amount_minor)} {x.currency}</strong></div>)}</article>}
      {tab==='users'&&<article className="admin-panel"><header><div><h3>Comptes utilisateurs</h3><p>Inscriptions récentes et crédits disponibles</p></div><Users/></header>{data.recent_users.map(x=><div className="admin-list-row" key={x.id}><div><b>{x.display_name||x.email||x.id}</b><small>{x.email} · Inscrit le {date(x.created_at)} · Connexion {date(x.last_sign_in_at)}</small></div><strong>{fmt(x.credits)} crédits</strong></div>)}</article>}
      {tab==='providers'&&<article className="admin-panel"><header><div><h3>Fournisseurs et modèles IA</h3><p>Diagnostic technique réservé à l’administration</p></div><Server/></header>{data.providers.map(p=><div className="admin-provider" key={p.id}><div><b>{p.name}</b><small>{p.code} · {fmt(p.models_active)} actifs / {fmt(p.models_total)} modèles · {fmt(p.models_disabled)} désactivés</small>{p.code==='alexya'&&<small className="admin-provider-note">Diagnostic : les modèles restent désactivés jusqu’à validation du compte API payant et configuration des tarifs fournisseur en FCFA.</small>}</div><span className={'admin-status '+statusClass(p.status)}>{p.status}</span></div>)}</article>}
      <article className="admin-panel"><header><div><h3>Abonnements récents</h3><p>État des forfaits clients</p></div><CreditCard/></header>{data.subscriptions.slice(0,8).map(x=><div className="admin-list-row" key={x.id}><div><b>{x.email||'Compte client'} · {x.plan||'Forfait'}</b><small>{date(x.created_at)} · Échéance {date(x.period_end)}</small></div><span className={'admin-status '+statusClass(x.status)}>{x.status}</span></div>)}</article>
    </>}</section>;
}
