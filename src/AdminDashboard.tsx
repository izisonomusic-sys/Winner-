import { useEffect, useState } from 'react';
import { Activity, BarChart3, CalendarDays, CheckCircle2, CircleDollarSign, Clock3, CreditCard, RefreshCw, Users, Wallet, XCircle, ShieldAlert } from 'lucide-react';
import { supabase } from './lib/supabase';

type DashboardData = {
  start_date:string; end_date:string; kpis:Record<string,number>; daily:any[];
  providers:any[]; recent_generations:any[]; recent_payments:any[];
  payments_by_provider:any[]; recent_users:any[]; subscriptions:any[];
};
const fmt=(n:number)=>new Intl.NumberFormat('fr-FR',{maximumFractionDigits:0}).format(Number(n||0));
const date=(v:string)=>v?new Date(v).toLocaleString('fr-FR',{dateStyle:'short',timeStyle:'short'}):'—';
const statusLabel=(s:string)=>({succeeded:'Réussie',completed:'Terminée',failed:'Échouée',error:'Erreur',rejected:'Rejetée',refused:'Refusée',declined:'Refusée',pending:'En attente',queued:'En file',processing:'En cours',running:'En cours',initiated:'Initialisée',cancelled:'Annulée',refunded:'Remboursée',active:'Actif',disabled:'Désactivé'} as Record<string,string>)[s]||s;
const statusClass=(s:string)=>['succeeded','completed','active'].includes(s)?'ok':['failed','error','rejected','refused','declined','disabled'].includes(s)?'bad':'pending';
const today=new Date().toISOString().slice(0,10);
const weekAgo=()=>{const d=new Date();d.setDate(d.getDate()-6);return d.toISOString().slice(0,10);};

export default function AdminDashboard(){
  const [startDate,setStartDate]=useState(weekAgo);
  const [endDate,setEndDate]=useState(today);
  const [data,setData]=useState<DashboardData|null>(null);
  const [margin,setMargin]=useState<any>(null);
  const [busy,setBusy]=useState(true);
  const [error,setError]=useState('');
  const [tab,setTab]=useState('overview');
  const load=async()=>{
    if(!supabase)return;
    if(startDate>endDate){setError('La date de début doit précéder la date de fin.');return;}
    setBusy(true);setError('');
    const [{data:result,error:err},{data:marginResult,error:marginErr}]=await Promise.all([
      supabase.rpc('winner_admin_dashboard_v2',{p_start_date:startDate,p_end_date:endDate}),
      supabase.rpc('winner_admin_margin_v1',{p_start_date:startDate,p_end_date:endDate})
    ]);
    if(err){setError(err.message);setData(null);}else setData(result as DashboardData);
    if(marginErr){setMargin(null);if(!err)setError('Marge estimée indisponible : '+marginErr.message);}else setMargin(marginResult);
    setBusy(false);
  };
  useEffect(()=>{void load();},[startDate,endDate]);
  const k=data?.kpis||{},daily=data?.daily||[];
  const maxGen=Math.max(1,...daily.map(x=>Number(x.generations||0)));
  const maxRevenue=Math.max(1,...daily.map(x=>Number(x.revenue_xof||0)));
  const tabs=[['overview','Vue générale'],['generations','Générations'],['payments','Paiements'],['providers','Fournisseurs IA'],['users','Utilisateurs']];
  return <section className="admin-dashboard admin-v2">
    <div className="admin-heading"><div><span className="eyebrow">CENTRE DE CONTRÔLE</span><h2>Administration WINNER</h2><p>Suivi de l’activité, des revenus et des marges estimées de WINNER.</p></div><div className="admin-tools admin-v2-tools"><div className="admin-date-filter"><label>Du <input type="date" value={startDate} max={endDate} onChange={e=>setStartDate(e.target.value)}/></label><label>Au <input type="date" value={endDate} min={startDate} max={today} onChange={e=>setEndDate(e.target.value)}/></label></div><button className="btn-outline" onClick={()=>void load()} disabled={busy}><RefreshCw size={15}/> Actualiser</button></div></div>
    {error&&<div className="admin-error">Chargement impossible : {error}</div>}
    {busy&&!data?<div className="empty-state"><Activity/><p>Chargement des indicateurs…</p></div>:data&&<>
      <div className="admin-kpi-grid admin-v2-kpis">
        <article><span><CircleDollarSign/> Revenus confirmés</span><strong>{fmt(k.revenue_period_xof)} F</strong><small>Total général : {fmt(k.revenue_total_xof)} FCFA</small></article>
        <article><span><CircleDollarSign/> Marge estimée générée</span><strong>{fmt(Number(margin?.margin_period_xof||0))} F</strong><small>Total général : {fmt(Number(margin?.margin_total_xof||0))} FCFA · {fmt(Number(margin?.priced_jobs_period||0))} créations réussies</small></article>
        <article><span><CheckCircle2/> Générations réussies</span><strong>{fmt(k.generations_succeeded)}</strong><small>{fmt(k.generations_period)} lancées sur la période</small></article>
        <article><span><ShieldAlert/> Échecs et rejets</span><strong>{fmt(Number(k.generations_failed||0)+Number(k.generations_rejected||0))}</strong><small>{fmt(k.generations_pending)} en attente ou en cours</small></article>
        <article><span><Users/> Utilisateurs</span><strong>{fmt(k.users_total)}</strong><small>+{fmt(k.users_period)} sur la période</small></article>
      </div>
      <div className="admin-status-strip">
        <span><Clock3/> {fmt(k.generations_pending)} générations en attente</span>
        <span><XCircle/> {fmt(k.generations_failed)} générations échouées</span>
        <span><ShieldAlert/> {fmt(k.generations_rejected)} générations refusées</span>
        <span><Wallet/> {fmt(k.credits_spent_period)} crédits consommés</span>
        <span><CreditCard/> {fmt(k.payments_pending)} paiements en attente</span>
        <span><CircleDollarSign/> {fmt(k.payments_failed)} paiements échoués</span>
        <span><CreditCard/> {fmt(k.payments_refunded)} paiements remboursés</span>
      </div>
      <nav className="admin-section-tabs admin-v2-tabs">{tabs.map(([id,label])=><button key={id} className={tab===id?'selected':''} onClick={()=>setTab(id)}>{label}</button>)}</nav>
      {tab==='overview'&&<>
        <div className="admin-charts-grid">
          <article className="admin-panel"><header><div><h3>Activité quotidienne</h3><p>Générations lancées et terminées</p></div><BarChart3/></header><div className="admin-bars">{daily.map(d=><div className="admin-bar-day" key={d.day}><div className="admin-bar-pair"><i style={{height:Math.max(3,Number(d.generations||0)/maxGen*100)+'%'}}/><i style={{height:Math.max(3,Number(d.successes||0)/maxGen*100)+'%'}}/></div><small>{new Date(d.day).toLocaleDateString('fr-FR',{day:'2-digit',month:'2-digit'})}</small><b>{fmt(d.generations)}</b></div>)}</div><div className="admin-legend"><span>Générations</span><span>Réussites</span></div></article>
          <article className="admin-panel"><header><div><h3>Revenus par jour</h3><p>Encaissements confirmés en FCFA</p></div><CircleDollarSign/></header><div className="admin-revenue-list">{daily.map(d=><div key={d.day}><span>{new Date(d.day).toLocaleDateString('fr-FR',{day:'2-digit',month:'short'})}</span><div><i style={{width:Math.max(1,Number(d.revenue_xof||0)/maxRevenue*100)+'%'}}/></div><b>{fmt(d.revenue_xof)} F</b></div>)}</div></article>
        </div>
        <article className="admin-panel"><header><div><h3>Calendrier d’activité</h3><p>Chaque journée de la période sélectionnée</p></div><CalendarDays/></header><div className="admin-calendar">{daily.map(d=><div key={d.day}><b>{new Date(d.day).toLocaleDateString('fr-FR',{weekday:'short',day:'2-digit',month:'short'})}</b><span>{fmt(d.generations)} générations</span><span>{fmt(d.successes)} réussies · {fmt(d.failures)} échecs/rejets</span><strong>{fmt(d.revenue_xof)} FCFA</strong></div>)}</div></article>
        <div className="admin-two-panels"><article className="admin-panel"><header><div><h3>Dernières générations</h3><p>Suivi des demandes clients</p></div><button onClick={()=>setTab('generations')}>Tout voir</button></header>{data.recent_generations.slice(0,8).map(x=><div className="admin-list-row" key={x.id}><div><b>{x.model||x.modality||'Génération'}</b><small>{x.provider||'Fournisseur'} · {x.email||x.user_id} · {date(x.created_at)}</small></div><span className={'admin-status '+statusClass(x.status)}>{statusLabel(x.status)}</span><strong>{fmt(x.credits)} cr</strong></div>)}</article><article className="admin-panel"><header><div><h3>Derniers paiements</h3><p>Transactions et fournisseurs</p></div><button onClick={()=>setTab('payments')}>Tout voir</button></header>{data.recent_payments.slice(0,8).map(x=><div className="admin-list-row" key={x.id}><div><b>{x.email||'Compte client'}</b><small>{x.provider} · {date(x.created_at)}</small></div><span className={'admin-status '+statusClass(x.status)}>{statusLabel(x.status)}</span><strong>{fmt(x.amount_xof)} F</strong></div>)}</article></div>
      </>}
      {tab==='generations'&&<article className="admin-panel"><header><div><h3>Journal des générations</h3><p>Réussites, échecs, refus, annulations et tâches en attente</p></div><Activity/></header>{data.recent_generations.length?data.recent_generations.map(x=><div className="admin-list-row admin-v2-row" key={x.id}><div><b>{x.model||x.modality} · {x.provider||'Fournisseur'}</b><small>{x.modality} · {x.email||x.user_id} · {date(x.created_at)}{x.error?' · '+x.error:''}</small></div><span className={'admin-status '+statusClass(x.status)}>{statusLabel(x.status)}</span><strong>{fmt(x.credits)} crédits</strong></div>):<div className="empty-state compact">Aucune génération sur cette période.</div>}</article>}
      {tab==='payments'&&<><article className="admin-panel"><header><div><h3>Suivi des paiements</h3><p>Statut et chiffre d’affaires par prestataire</p></div><CreditCard/></header>{data.payments_by_provider.map(x=><div className="admin-provider" key={x.provider}><div><b>{x.provider}</b><small>{fmt(x.count)} opérations · {fmt(x.succeeded)} réussies · {fmt(x.pending)} en attente · {fmt(x.failed)} échouées</small></div><strong>{fmt(x.revenue_xof)} FCFA</strong></div>)}</article><article className="admin-panel"><header><div><h3>Historique des transactions</h3><p>Montants affichés en FCFA (et non en centimes)</p></div><CircleDollarSign/></header>{data.recent_payments.map(x=><div className="admin-list-row" key={x.id}><div><b>{x.email||'Compte client'}</b><small>{x.purpose} · {x.provider} · {date(x.created_at)}</small></div><span className={'admin-status '+statusClass(x.status)}>{statusLabel(x.status)}</span><strong>{fmt(x.amount_xof)} {x.currency}</strong></div>)}</article></>}
      {tab==='providers'&&<div className="admin-provider-grid">{data.providers.map(p=><article className="admin-provider-card" key={p.id}><header><div><b>{p.name}</b><small>{p.code} · {fmt(p.models_active)} actifs / {fmt(p.models_total)} modèles · {fmt(p.models_disabled)} désactivés</small></div><span className={'admin-status '+statusClass(p.status)}>{statusLabel(p.status)}</span></header><div className="admin-model-list">{(p.models||[]).map((m:any)=><div className="admin-model-row" key={m.id}><div><b>{m.name}</b><small>{m.modality} · {m.code}</small><small>{fmt(m.jobs_total)} demandes · {fmt(m.jobs_succeeded)} réussies · {fmt(m.jobs_failed)} échecs · {fmt(m.jobs_rejected)} refusées · {fmt(m.jobs_pending)} en attente</small>{(m.pricing||[]).length===0&&<small className="admin-provider-note">Aucun tarif actif configuré.</small>}{(m.pricing||[]).slice(0,2).map((price:any,i:number)=><small key={i}>Tarif : {fmt(price.customer_price_xof)} F · coût fournisseur {fmt(price.provider_cost_xof)} F · {price.unit}{price.resolution&&price.resolution!=='any'?' · '+price.resolution:''}</small>)}</div><span className={'admin-status '+statusClass(m.status)}>{statusLabel(m.status)}</span></div>)}</div></article>)}</div>}
      {tab==='users'&&<article className="admin-panel"><header><div><h3>Utilisateurs inscrits sur la période</h3><p>Comptes et soldes de crédits</p></div><Users/></header>{data.recent_users.map(x=><div className="admin-list-row" key={x.id}><div><b>{x.display_name||x.email||x.id}</b><small>{x.email} · Inscrit le {date(x.created_at)} · Connexion {date(x.last_sign_in_at)}</small></div><strong>{fmt(x.credits)} crédits</strong></div>)}</article>}
      <article className="admin-panel admin-subscriptions-panel"><header><div><h3>Abonnements récents</h3><p>État des forfaits clients</p></div><CreditCard/></header>{data.subscriptions.slice(0,8).map(x=><div className="admin-list-row" key={x.id}><div><b>{x.email||'Compte client'} · {x.plan||'Forfait'}</b><small>{date(x.created_at)} · Échéance {date(x.period_end)}</small></div><span className={'admin-status '+statusClass(x.status)}>{statusLabel(x.status)}</span></div>)}</article>
    </>}
  </section>;
}
