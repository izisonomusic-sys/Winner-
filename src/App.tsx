import { useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from './lib/supabase';
import AdminDashboard from './AdminDashboard';
import {
  ArrowRight, ArrowLeft, AudioLines, Check, ChevronDown, Clapperboard, Download, Film,
  Image as ImageIcon, Library, LogOut, Menu, Music2, Plus, Settings,
  ShieldCheck, Sparkles, Upload, UserRound, Wallet, X, Zap, BarChart3
} from 'lucide-react';

type Page = 'home'|'ad'|'video'|'image'|'music'|'voice'|'influencers'|'library'|'wallet'|'plans'|'subscription-checkout'|'profile'|'settings'|'legal'|'advisor'|'admin';
type Provider = { id:string; code:string; name:string; status:string; logo_url?:string|null };
type Model = { id:string; provider_id:string; code:string; name:string; modality:string; status:string; minimum_plan?:string; capabilities?:Record<string,unknown> };
type LibraryAsset = { id:string; generation_job_id:string|null; asset_type:string; object_path:string; mime_type:string|null; size_bytes:number|null; duration_seconds:number|null; created_at:string; signedUrl?:string; downloadUrl?:string };
const money = (n:number) => new Intl.NumberFormat('fr-FR').format(n);
const durationOptions = [5,10,15,20,30,45,60,90,120,180,240,300];

function App(){
  const [session,setSession]=useState<Session|null>(null);
  const [authOpen,setAuthOpen]=useState(false);
  const [authMode,setAuthMode]=useState<'signup'|'login'>('signup');
  const [page,setPage]=useState<Page>('home');
  const [mobileNav,setMobileNav]=useState(false);
  const [email,setEmail]=useState('');
  const [password,setPassword]=useState('');
  const [confirm,setConfirm]=useState('');
  const [displayName,setDisplayName]=useState('');
  const [authError,setAuthError]=useState('');
  const [authBusy,setAuthBusy]=useState(false);
  const [credits,setCredits]=useState(0);
  const [userName,setUserName]=useState('Créateur');
  const [notice,setNotice]=useState('');
  const [isAdmin,setIsAdmin]=useState(false);
  const [adminCheckComplete,setAdminCheckComplete]=useState(false);
  const [providers,setProviders]=useState<Provider[]>([]);
  const [models,setModels]=useState<Model[]>([]);
  const [newsletterEmail,setNewsletterEmail]=useState('');
  const [newsletterNotice,setNewsletterNotice]=useState('');
  const [walletAmount,setWalletAmount]=useState('100');
  const [profileName,setProfileName]=useState('');
  const [profileTab,setProfileTab]=useState<'info'|'purchases'|'subscriptions'>('info');
  const [purchaseHistory,setPurchaseHistory]=useState<any[]>([]);
  const [subscriptionHistory,setSubscriptionHistory]=useState<any[]>([]);
  const [libraryAssets,setLibraryAssets]=useState<LibraryAsset[]>([]);
  const [plans,setPlans]=useState<any[]>([]);
  const [entitlements,setEntitlements]=useState<any>(null);
  const [paymentProvider,setPaymentProvider]=useState<'saspay'|'paydunya_softpay'>('saspay');
  const [paymentCountry,setPaymentCountry]=useState('TG');
  const [paymentCatalog,setPaymentCatalog]=useState<any>(null);
  const [paymentCatalogError,setPaymentCatalogError]=useState('');
  const [paymentCatalogLoading,setPaymentCatalogLoading]=useState(false);
  const [paymentMethod,setPaymentMethod]=useState('');
  const [paymentOtp,setPaymentOtp]=useState('');
  const [paymentPhone,setPaymentPhone]=useState('');
  const [selectedPlan,setSelectedPlan]=useState<any>(null);
  const [checkoutName,setCheckoutName]=useState('');
  const [checkoutEmail,setCheckoutEmail]=useState('');
  const [pageHistory,setPageHistory]=useState<Page[]>([]);
  const [paymentBusy,setPaymentBusy]=useState(false);
  const [pendingPaymentId,setPendingPaymentId]=useState('');
  const [libraryBusy,setLibraryBusy]=useState(false);
  const [subscriptionConsentOpen,setSubscriptionConsentOpen]=useState(false);
  const [legalOpen,setLegalOpen]=useState(false);
  const countryFlags:Record<string,string>={TG:'🇹🇬',BJ:'🇧🇯',CI:'🇨🇮',SN:'🇸🇳',BF:'🇧🇫',CM:'🇨🇲'};
  const countryNames:Record<string,string>={TG:'Togo',BJ:'Bénin',CI:'Côte d’Ivoire',SN:'Sénégal',BF:'Burkina Faso',CM:'Cameroun'};
  const paymentCountries=(paymentCatalog?.available_countries?.length?paymentCatalog.available_countries:[{code:'TG',name:'Togo'}]).map((c:any)=>({...c,name:countryNames[c.code]||c.name}));
  const currentPaymentMethods=paymentCatalog?.methods_by_country?.[paymentCountry]||[];
  const selectedPaymentMethod=currentPaymentMethods.find((m:any)=>m.alias===paymentMethod);
  const promoTexts=['Publicités vidéo prêtes pour vos réseaux sociaux','Création de vidéos avec plusieurs modèles IA','Images et affiches professionnelles en quelques clics','Influenceuses IA et contenus pour vos campagnes','Création de musiques et de voix IA','Bibliothèque privée pour retrouver vos créations','Un portefeuille unique pour gérer vos crédits'];

  useEffect(()=>{
    if(!supabase)return;
    supabase.auth.getSession().then(({data})=>setSession(data.session));
    const {data:{subscription}}=supabase.auth.onAuthStateChange((_event,next)=>setSession(next));
    return()=>subscription.unsubscribe();
  },[]);

  useEffect(()=>{if(session?.user.email)setCheckoutEmail(current=>current||session.user.email||'');},[session]);

  useEffect(()=>{
    let active=true;
    setIsAdmin(false);
    setAdminCheckComplete(false);
    if(!supabase||!session)return ()=>{active=false;};
    supabase.rpc('is_winner_admin').then(({data,error})=>{if(active){setIsAdmin(!error&&data===true);setAdminCheckComplete(true);}});
    return()=>{active=false;};
  },[session]);

  useEffect(()=>{
    if(!supabase||!session)return;
    let active=true;
    Promise.all([
      supabase.from('ai_providers').select('id,code,name,status,logo_url').order('name'),
      supabase.from('ai_models').select('id,provider_id,code,name,modality,status,minimum_plan,capabilities').order('name')
    ]).then(([p,m])=>{
      if(!active)return;
      if(p.error)setNotice('Impossible de charger les fournisseurs IA : '+p.error.message);
      else setProviders((p.data||[]) as Provider[]);
      if(m.error)setNotice('Impossible de charger les modèles IA : '+m.error.message);
      else setModels((m.data||[]) as Model[]);
    });
    return()=>{active=false;};
  },[session]);

  useEffect(()=>{if(!session||!supabase)return;let active=true;setPaymentCatalogLoading(true);setPaymentCatalogError('');supabase.functions.invoke('saspay-catalog',{body:{country:paymentCountry}}).then(({data,error})=>{if(!active)return;if(error||!data?.ok){setPaymentCatalogError(data?.message||error?.message||'Catalogue marchand SasPay indisponible.');return;}setPaymentCatalog(data);if(data.available_countries?.length&&!data.available_countries.some((c:any)=>c.code===paymentCountry)){setPaymentCountry(data.available_countries[0].code);setPaymentMethod('');setPaymentOtp('');}}).catch(e=>{if(active)setPaymentCatalogError(e instanceof Error?e.message:'Catalogue SasPay indisponible.');}).finally(()=>{if(active)setPaymentCatalogLoading(false);});return()=>{active=false;};},[session,paymentCountry]);

  useEffect(()=>{
    if(!session||!supabase)return;
    let active=true;
    const load=async()=>{
      const [{data:profile},{data:wallet}]=await Promise.all([
        supabase!.from('profiles').select('display_name').eq('id',session.user.id).maybeSingle(),
        supabase!.from('credit_wallets').select('balance').eq('user_id',session.user.id).maybeSingle()
      ]);
      if(active){
        const name=profile?.display_name||session.user.user_metadata?.display_name||session.user.email?.split('@')[0]||'Créateur';
        setUserName(name); setProfileName(name); setCredits(Number(wallet?.balance||0));
      }
    };
    load();
    return()=>{active=false;};
  },[session]);

  useEffect(()=>{const params=new URLSearchParams(window.location.search);const paymentId=params.get('payment_id');if(params.get('paydunya_return')==='1'&&paymentId){setPendingPaymentId(paymentId);window.history.replaceState({},'',window.location.pathname);}},[]);

  useEffect(()=>{if(!session||!supabase||!['wallet','plans','video','ad','image','music'].includes(page))return;let active=true;supabase.from('credit_wallets').select('balance').eq('user_id',session.user.id).maybeSingle().then(({data})=>{if(active)setCredits(Number(data?.balance||0));});return()=>{active=false;};},[page,session]);

  useEffect(()=>{if(!session||!supabase)return;let active=true;(async()=>{const [{data:ent},{data:planRows}]=await Promise.all([supabase!.rpc('get_my_winner_entitlements'),supabase!.from('subscription_plans').select('id,code,name,price_minor,included_credits,features').eq('is_active',true).order('sort_order')]);if(active){setEntitlements(ent||{plan_code:'free',features:{}});setPlans(planRows||[]);}})();return()=>{active=false;};},[session,page]);

  useEffect(()=>{if(!pendingPaymentId||!supabase||!session)return;let attempts=0;const timer=window.setInterval(async()=>{attempts++;const {data:before}=await supabase!.from('payment_transactions').select('provider,status').eq('id',pendingPaymentId).maybeSingle();if(before?.provider==='paydunya'||before?.provider==='paydunya_softpay')await supabase!.functions.invoke('paydunya-verify-payment',{body:{payment_id:pendingPaymentId}}).catch(()=>null);else await supabase!.functions.invoke('saspay-verify-payment',{body:{payment_id:pendingPaymentId}}).catch(()=>null);const {data}=await supabase!.from('payment_transactions').select('status').eq('id',pendingPaymentId).maybeSingle();if(data?.status==='succeeded'){window.clearInterval(timer);setPendingPaymentId('');const {data:wallet}=await supabase!.from('credit_wallets').select('balance').eq('user_id',session.user.id).maybeSingle();setCredits(Number(wallet?.balance||0));const {data:ent}=await supabase!.rpc('get_my_winner_entitlements');setEntitlements(ent||null);setNotice('Paiement confirmé. Votre portefeuille ou abonnement a été mis à jour.');}else if(data?.status==='failed'||data?.status==='cancelled'||attempts>=45){window.clearInterval(timer);setPendingPaymentId('');if(data?.status!=='succeeded')setNotice(data?.status==='failed'?'Le paiement a échoué. Aucun crédit n’a été ajouté.':'Paiement toujours en attente. Revenez vérifier votre historique.');}},10000);return()=>window.clearInterval(timer);},[pendingPaymentId,session]);

  useEffect(()=>{if(page!=='profile'||!session||!supabase)return;let active=true;(async()=>{const [payments,subs]=await Promise.all([supabase!.from('payment_transactions').select('id,provider,amount_minor,currency,status,purpose,created_at,confirmed_at').eq('user_id',session.user.id).order('created_at',{ascending:false}).limit(100),supabase!.from('subscriptions').select('id,status,current_period_start,current_period_end,cancel_at_period_end,created_at,subscription_plans(name,price_minor,billing_interval)').eq('user_id',session.user.id).order('created_at',{ascending:false}).limit(50)]);if(!active)return;setPurchaseHistory((payments.data||[]) as any[]);setSubscriptionHistory((subs.data||[]) as any[]);})();return()=>{active=false;};},[page,session]);

  useEffect(()=>{if(page!=='library'||!session||!supabase)return;let active=true;setLibraryBusy(true);(async()=>{const {data,error}=await supabase!.from('generation_assets').select('id,generation_job_id,asset_type,object_path,mime_type,size_bytes,duration_seconds,created_at').eq('user_id',session.user.id).order('created_at',{ascending:false}).limit(100);if(!active)return;if(error){setNotice('Impossible de charger la bibliothèque : '+error.message);setLibraryAssets([]);setLibraryBusy(false);return;}const rows=(data||[]) as LibraryAsset[];const signed=await Promise.all(rows.map(async item=>{const {data:link}=await supabase!.storage.from('winner-creations').createSignedUrl(item.object_path,3600);const {data:download}=await supabase!.storage.from('winner-creations').createSignedUrl(item.object_path,3600,{download:true});return {...item,signedUrl:link?.signedUrl,downloadUrl:download?.signedUrl};}));if(active){setLibraryAssets(signed);setLibraryBusy(false);}})();return()=>{active=false;};},[page,session]);

  const openAuth=(mode:'signup'|'login')=>{setAuthMode(mode);setAuthOpen(true);setAuthError('');};
  const submitAuth=async(e:FormEvent)=>{
    e.preventDefault(); setAuthError('');
    if(!supabase){setAuthError('La connexion Supabase doit être configurée.');return;}
    if(password.length<8){setAuthError('Le mot de passe doit contenir au moins 8 caractères.');return;}
    if(authMode==='signup'&&password!==confirm){setAuthError('Les mots de passe ne correspondent pas.');return;}
    if(authMode==='signup'&&!displayName.trim()){setAuthError('Entre ton nom.');return;}
    setAuthBusy(true);
    try{
      if(authMode==='signup'){
        const {data,error}=await supabase.auth.signUp({email:email.trim().toLowerCase(),password,options:{data:{display_name:displayName.trim()}}});
        if(error)throw error;
        if(!data.session){
          setAuthError('Le compte a été créé, mais Supabase demande encore une confirmation email. Pour activer l’accès direct, désactive « Confirm email » dans Authentication > Providers > Email du projet WINNER.');
        }else{setAuthOpen(false);setNotice('Bienvenue sur WINNER !');}
      }else{
        const {error}=await supabase.auth.signInWithPassword({email:email.trim().toLowerCase(),password});
        if(error)throw error;
        setAuthOpen(false);setNotice('Connexion réussie.');
      }
    }catch(err){setAuthError(err instanceof Error?err.message:'Une erreur est survenue.');}
    finally{setAuthBusy(false);}
  };

  const signOut=async()=>{await supabase?.auth.signOut();setPage('home');};
  const go=(p:Page)=>{if(!session){openAuth('signup');return;}setPageHistory(h=>[...h,page]);setPage(p);setMobileNav(false);};
  const nav=[
    ['home','Vue d’ensemble',Sparkles],['advisor','Assistant IA',Sparkles],['ad','Créer une publicité',Zap],['video','Vidéo IA',Clapperboard],
    ['image','Créer une image',ImageIcon],['influencers','Influenceuses IA',Sparkles],['music','Créer une musique',Music2],['voice','Créer une voix',AudioLines],
    ['library','Ma bibliothèque',Library],['wallet','Mes crédits',Wallet],['plans','Abonnements',Zap],
    ['profile','Mon profil',UserRound],['settings','Paramètres',Settings]
  ] as const;
  const titles:Record<Page,string>={admin:'Administration WINNER',home:'Votre espace créatif',ad:'Créer une publicité',video:'Créer une vidéo avec IA',image:'Créer une image',music:'Créer une musique',voice:'Créer une voix IA',influencers:'Studio influenceuses IA',library:'Ma bibliothèque',wallet:'Mon portefeuille',plans:'Abonnements WINNER','subscription-checkout':'Finaliser votre abonnement',profile:'Mon profil',settings:'Paramètres',legal:'Informations légales',advisor:'Assistant de création IA'};

  const startSasPayPayment=async(payload:{purpose:'credit_purchase'|'subscription';credits?:number;plan_id?:string;customer_name?:string;customer_email?:string;otp?:string})=>{
    if(!supabase||!session){openAuth('login');return;}
    const customerEmail=String(payload.customer_email||checkoutEmail||session.user.email||'').trim().toLowerCase();
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail)){setNotice('Entre une adresse email valide pour recevoir le reçu de paiement.');return;}
    if(paymentProvider==='paydunya_softpay'){
      const phone=paymentPhone.trim().replace(/[\\s().-]/g,'');
      const digits=phone.replace(/\\D/g,'');
      const local=digits.startsWith('228')?digits.slice(3):digits;
      if(!/^\\d{8}$/.test(local)){setNotice('Entre un numéro togolais valide à 8 chiffres.');return;}
      if(!['t_money_togo','moov_togo'].includes(paymentMethod)){setNotice('Choisis T-Money ou Moov Togo pour le paiement de secours.');return;}
      setPaymentBusy(true);setNotice('Connexion à PayDunya SoftPay (secours)…');
      try{
        const {data,error}=await supabase.functions.invoke('paydunya-softpay-create-payment',{body:{...payload,country:'TG',network_alias:paymentMethod,phone:local,customer_name:payload.customer_name||userName,customer_email:customerEmail,idempotency_key:crypto.randomUUID()}});
        if(error){let message=error.message;try{const details=await (error as any).context?.json();message=details?.message||details?.error||message;}catch{}throw new Error(message);}
        if(!data?.ok||!data?.payment_id)throw new Error(data?.message||'PayDunya SoftPay ne peut pas démarrer le paiement de secours.');
        setPendingPaymentId(String(data.payment_id));
        setNotice(data.message||'Demande PayDunya SoftPay envoyée. Valide la notification sur ton téléphone ; WINNER vérifiera le paiement avant tout crédit.');
      }catch(err){setNotice(err instanceof Error?err.message:'Impossible de démarrer PayDunya SoftPay.');}
      finally{setPaymentBusy(false);}
      return;
    }
    const phone=paymentPhone.trim().replace(/[\s().-]/g,'');
    const callingCodes:Record<string,string>={TG:'228',BJ:'229',CI:'225',SN:'221',BF:'226',CM:'237'};
    const localLengths:Record<string,number>={TG:8,BJ:10,CI:10,SN:9,BF:8,CM:9};
    const selectedCountry=paymentCountries.find((c:any)=>c.code===paymentCountry);
    const dial=String(selectedCountry?.dial_code||callingCodes[paymentCountry]||'').replace(/^\+/,'');
    const digits=phone.replace(/\D/g,'');
    const minLength=Number(selectedCountry?.phone_min_length||localLengths[paymentCountry]||6);
    const maxLength=Number(selectedCountry?.phone_max_length||localLengths[paymentCountry]||15);
    const hasInternationalPrefix=paymentPhone.trim().startsWith('+');
    const local=digits.startsWith(dial)&&(hasInternationalPrefix||digits.length>maxLength)?digits.slice(dial.length):digits;
    if(!dial||local.length<minLength||local.length>maxLength||!/^\d+$/.test(local)){setNotice('Entre un numéro valide pour le pays sélectionné ('+'+'+dial+').');return;}
    if(selectedPaymentMethod?.otp_required&&!paymentOtp.trim()){setNotice(selectedPaymentMethod.otp_instructions||'Ce moyen de paiement exige un code OTP avant la validation.');return;}
    const normalizedPhone='+'+dial+local;
    setPaymentBusy(true);setNotice('Connexion sécurisée à SasPay…');
    try{
      const {data,error}=await supabase.functions.invoke('saspay-create-payment',{body:{...payload,country:paymentCountry,network_alias:paymentMethod,phone:normalizedPhone,otp:paymentOtp.trim()||undefined,customer_name:payload.customer_name||userName,customer_email:customerEmail,idempotency_key:crypto.randomUUID()}});
      if(error){let message=error.message;try{const details=await (error as any).context?.json();message=details?.message||details?.error?.message||(typeof details?.error==='string'?details.error:message);}catch{}throw new Error(message);}
      if(data?.error||!data?.ok||!data?.payment_id)throw new Error(data?.message||data?.error||'SasPay n’a pas retourné de référence de paiement.');
      setPendingPaymentId(String(data.payment_id));
      if(data.checkout_url){window.location.assign(data.checkout_url);return;}
      setNotice(data.message||'Demande envoyée. Confirme la notification sur ton téléphone ; WINNER vérifiera le résultat avant tout crédit.');
    }catch(err){setNotice(err instanceof Error?err.message:'Impossible de démarrer le paiement SasPay.');}
    finally{setPaymentBusy(false);}
  };

  const subscribeNewsletter=async(e:FormEvent)=>{
    e.preventDefault();setNewsletterNotice('');
    if(!supabase){setNewsletterNotice('Le service newsletter sera disponible après configuration.');return;}
    const normalized=newsletterEmail.trim().toLowerCase();
    const {error}=await supabase.from('newsletter_subscribers').insert({email:normalized});
    if(error&&error.code!=='23505'){setNewsletterNotice('Inscription impossible pour le moment.');return;}
    setNewsletterNotice('Merci ! Votre adresse est inscrite à la newsletter.');setNewsletterEmail('');
  };

  const saveProfile=async(e:FormEvent)=>{
    e.preventDefault();
    if(!supabase)return;
    const name=profileName.trim();
    const {error}=await supabase.auth.updateUser({data:{display_name:name}});
    if(error){setNotice(error.message);return;}
    await supabase.from('profiles').update({display_name:name}).eq('id',session!.user.id);
    setUserName(name);setNotice('Profil mis à jour.');
  };

  const cancelSubscription=async(subscriptionId:string)=>{if(!supabase)return;const {data,error}=await supabase.rpc('request_subscription_cancellation',{p_subscription_id:subscriptionId});if(error||data?.ok===false){setNotice(error?.message||data?.message||'Impossible de demander l’annulation.');return;}setSubscriptionHistory(rows=>rows.map(row=>row.id===subscriptionId?{...row,cancel_at_period_end:true}:row));setNotice('Annulation programmée : votre accès reste actif jusqu’à la fin de la période payée.');};

  const adminRoute = window.location.pathname === '/admin' || window.location.pathname.startsWith('/admin/');
  if (adminRoute) {
    if (session && !adminCheckComplete) return <div className="admin-login-shell"><section className="admin-login-card"><h1>Vérification des accès…</h1><p>Nous vérifions les autorisations de votre compte.</p></section></div>;
    if (session && isAdmin) return <div className="admin-standalone"><header className="admin-standalone-header"><a className="brand" href="/"><span className="brand-mark">W</span><span>WINNER<span className="brand-dot">.</span></span></a><div><strong>Administration sécurisée</strong><button className="btn-outline" onClick={signOut}>Déconnexion</button></div></header><main className="admin-standalone-content"><AdminDashboard/></main></div>;
    if (session && !isAdmin) return <div className="admin-login-shell"><section className="admin-login-card"><span className="brand-mark">W</span><h1>Accès administrateur refusé</h1><p>Ce compte n’a pas les autorisations nécessaires pour consulter l’administration WINNER.</p><button className="btn-primary" onClick={signOut}>Se déconnecter</button><a href="/">Retour à l’accueil</a></section></div>;
    return <div className="admin-login-shell"><form className="admin-login-card" onSubmit={async e=>{e.preventDefault();setAuthError('');if(!supabase){setAuthError('Service de connexion indisponible.');return;}setAuthBusy(true);const {error}=await supabase.auth.signInWithPassword({email:email.trim().toLowerCase(),password});setAuthBusy(false);if(error)setAuthError('Adresse email ou mot de passe incorrect.');}}><a className="brand" href="/"><span className="brand-mark">W</span><span>WINNER<span className="brand-dot">.</span></span></a><span className="eyebrow">ESPACE PRIVÉ</span><h1>Connexion administrateur</h1><p>Connectez-vous avec votre compte autorisé pour consulter les performances de WINNER.</p><label>Adresse email<input type="email" autoComplete="username" required value={email} onChange={e=>setEmail(e.target.value)} placeholder="Adresse email"/></label><label>Mot de passe<input type="password" autoComplete="current-password" required value={password} onChange={e=>setPassword(e.target.value)} placeholder="Mot de passe"/></label>{authError&&<p className="admin-login-error">{authError}</p>}<button className="btn-primary" type="submit" disabled={authBusy}>{authBusy?'Connexion…':'Accéder à l’administration'}</button><a href="/">Retour à l’accueil WINNER</a></form></div>;
  }
  return <div className="app-shell">
    {!session ? <>
      <header className="public-header">
        <a className="brand" href="#" onClick={e=>{e.preventDefault();setPage('home')}}><span className="brand-mark">W</span><span>WINNER<span className="brand-dot">.</span></span></a>
        <nav className="public-nav"><a href="#studios">Studios</a><a href="#how">Comment ça marche</a><a href="#pricing">Crédits</a></nav>
        <div className="header-actions"><button className="btn-ghost" onClick={()=>openAuth('login')}>Connexion</button><button className="btn-primary small" onClick={()=>openAuth('signup')}>Créer mon compte <ArrowRight size={15}/></button></div>
      </header>
      <main>
        <section className="hero">
          <div className="hero-copy"><div className="eyebrow"><Sparkles size={14}/> LE STUDIO CRÉATIF IA POUR L'AFRIQUE</div>
            <h1>Vos idées méritent<br/><span>de devenir virales.</span></h1>
            <p className="hero-lead">Créez des vidéos publicitaires, des vidéos IA, des images et de la musique avec plusieurs intelligences artificielles depuis une seule plateforme.</p>
            <div className="hero-actions"><button className="btn-primary" onClick={()=>openAuth('signup')}>Créer mon compte <ArrowRight size={17}/></button><button className="btn-outline" onClick={()=>document.getElementById('studios')?.scrollIntoView({behavior:'smooth'})}>Découvrir les studios</button></div>
            <div className="hero-proof"><span><ShieldCheck size={15}/> Paiement adapté à l'Afrique</span><span><LayersIcon/> Plusieurs fournisseurs IA</span></div>
          </div>
          <div className="hero-art"><div className="orb orb-a"/><div className="orb orb-b"/><div className="creative-window"><div className="window-top"><span/><span/><span/><b>WINNER STUDIO</b></div><div className="preview-card"><div className="preview-glow"><Sparkles size={32}/><strong>Imaginez.</strong><span>Créez votre prochaine publicité.</span></div><div className="preview-tag">AI VIDEO STUDIO</div></div><div className="window-bottom"><span><AudioLines size={15}/> Création intelligente</span><span className="live-dot">● En ligne</span></div></div><div className="float-chip chip-one"><Clapperboard size={16}/> Vidéo IA</div><div className="float-chip chip-two"><ImageIcon size={16}/> Image IA</div><div className="float-chip chip-three"><Music2 size={16}/> Musique IA</div></div>
        </section>
        <section className="studio-section" id="studios"><div className="section-heading"><div className="eyebrow">UN SEUL COMPTE, PLUSIEURS STUDIOS</div><h2>Tout ce qu'il faut pour créer.</h2><p>Des outils simples pour transformer vos idées en contenus.</p></div>
          <div className="studio-grid">
            <button className="studio-card video-card" onClick={()=>openAuth('signup')}><span className="studio-icon"><Zap/></span><h3>Créer une publicité</h3><p>Concevez une vidéo promotionnelle pour vos produits et services.</p><span className="card-link">Découvrir <ArrowRight size={15}/></span></button>
            <button className="studio-card swap-card" onClick={()=>openAuth('signup')}><span className="studio-icon"><Clapperboard/></span><h3>Créer une vidéo avec IA</h3><p>Générez des vidéos pour TikTok, Instagram, Facebook et YouTube.</p><span className="card-link">Découvrir <ArrowRight size={15}/></span></button>
            <button className="studio-card image-card" onClick={()=>openAuth('signup')}><span className="studio-icon"><ImageIcon/></span><h3>Créer une image</h3><p>Créez des affiches et des photos professionnelles de produits.</p><span className="card-link">Découvrir <ArrowRight size={15}/></span></button>
            <button className="studio-card music-card" onClick={()=>openAuth('signup')}><span className="studio-icon"><Music2/></span><h3>Créer une musique</h3><p>Imaginez des chansons, des voix et des contenus audio.</p><span className="card-link">Découvrir <ArrowRight size={15}/></span></button>
          </div>
        </section>
        <section className="how-section" id="how"><div><div className="eyebrow">SIMPLE ET TRANSPARENT</div><h2>De l'idée au contenu,<br/>en quelques étapes.</h2></div><div className="steps"><div><b>01</b><strong>Choisissez votre IA</strong><p>Sélectionnez un fournisseur puis un modèle compatible.</p></div><div><b>02</b><strong>Personnalisez</strong><p>Décrivez votre idée, la durée et la qualité.</p></div><div><b>03</b><strong>Créez et téléchargez</strong><p>Retrouvez les résultats dans votre bibliothèque.</p></div></div></section>
        <section className="pricing-strip" id="pricing"><div><div className="eyebrow">COMMENCEZ À VOTRE RYTHME</div><h2>Un portefeuille unique de crédits.</h2><p>Achetez des crédits à tout moment ou recevez ceux de votre abonnement dans le même solde.</p></div><button className="btn-primary" onClick={()=>openAuth('signup')}>Commencer gratuitement <ArrowRight size={16}/></button></section>
      </main>
      <footer className="public-footer full-footer">
        <div className="footer-main"><div className="footer-brand"><a className="brand" href="#"><span className="brand-mark">W</span><span>WINNER<span className="brand-dot">.</span></span></a><p>La création par intelligence artificielle, accessible à tous les créateurs africains.</p><span className="footer-slogan">Créez. Innovez. Gagnez.</span></div>
          <div className="footer-links"><strong>Plateforme</strong><a href="#studios">Nos studios</a><a href="#how">Comment ça marche</a><a href="#pricing">Crédits et abonnements</a></div>
          <div className="footer-links"><strong>Informations</strong><a href="#terms" onClick={e=>{e.preventDefault();setLegalOpen(true)}}>Conditions d'utilisation</a><a href="#privacy" onClick={e=>{e.preventDefault();setLegalOpen(true)}}>Politique de confidentialité</a><a href="#legal" onClick={e=>{e.preventDefault();setLegalOpen(true)}}>Mentions légales</a></div>
          <form className="newsletter" onSubmit={subscribeNewsletter}><strong>Newsletter</strong><p>Recevez les nouveautés et conseils de création IA.</p><div><input type="email" required value={newsletterEmail} onChange={e=>setNewsletterEmail(e.target.value)} placeholder="Votre adresse email"/><button aria-label="S'inscrire à la newsletter"><ArrowRight size={17}/></button></div>{newsletterNotice&&<small>{newsletterNotice}</small>}</form>
        </div>
        <div className="footer-bottom"><span>© {new Date().getFullYear()} WINNER. Tous droits réservés.</span><span>Conçu pour les créateurs d'Afrique.</span><a href="mailto:contact@getwinner.com">Contact</a></div>
      </footer>
    </> : <div className="dashboard-layout">
      {mobileNav&&<button type="button" className="mobile-nav-backdrop" aria-label="Fermer le menu et revenir à l’accueil" onClick={()=>setMobileNav(false)}/>}
      <aside className={mobileNav?'sidebar open':'sidebar'}><a className="brand sidebar-brand" href="#"><span className="brand-mark">W</span><span>WINNER<span className="brand-dot">.</span></span></a><div className="workspace-label">ESPACE PERSONNEL</div><nav className="side-nav">{nav.map(([p,label,Icon])=><button key={p} className={page===p?'active':''} onClick={()=>go(p)}><Icon size={18}/>{label}{p==='video'&&<span className="nav-new">NEW</span>}</button>)}{isAdmin&&<button className={page==='admin'?'active':''} onClick={()=>go('admin')}><BarChart3 size={18}/>Administration</button>}</nav><div className="sidebar-bottom"><div className="help-card"><Sparkles size={17}/><strong>Besoin d'inspiration ?</strong><span>Donnez vie à votre prochaine idée.</span></div><button onClick={signOut}><LogOut size={17}/> Déconnexion</button></div></aside>
      <div className="dashboard-main"><header className="dash-header"><div className="dash-heading-actions"><button className="icon-btn mobile-menu" onClick={()=>setMobileNav(!mobileNav)}><Menu/></button>{page!=='home'&&<button className="btn-outline back-button" onClick={()=>{const previous=pageHistory[pageHistory.length-1]||'home';setPageHistory(h=>h.slice(0,-1));setPage(previous);}}><ArrowLeft size={15}/> Retour</button>}<div><span className="breadcrumb">WINNER / ESPACE</span><h1>{titles[page]}</h1></div></div><div className="dash-user"><button className="credit-pill" onClick={()=>go('wallet')}><Sparkles size={15}/>{money(credits)} crédits</button><div className="avatar">{userName.slice(0,1).toUpperCase()}</div><span>{userName}</span><ChevronDown size={15}/></div></header>
        {notice&&!isAdmin&&<div className="notice" onClick={()=>setNotice('')}>{notice}<X size={14}/></div>}
        <div className="dash-content">
          {page==='admin'&&isAdmin&&<AdminDashboard/>}{page==='admin'&&!isAdmin&&<div className="settings-card"><h2>Accès réservé</h2><p>Ce tableau de bord est réservé aux administrateurs WINNER.</p></div>}
          {page==='advisor'&&<CreationAdvisor onNavigate={(next)=>go(next)}/>}{page==='home'&&<><div className="welcome-banner"><div><span className="eyebrow">VOTRE ESPACE CRÉATIF</span><h2>Bonjour {userName} 👋<br/>Qu'allons-nous créer aujourd'hui ?</h2><p>Choisissez un studio pour commencer.</p><button className="btn-primary" onClick={()=>go('ad')}>Créer une publicité <ArrowRight size={16}/></button></div><div className="banner-symbol"><Sparkles size={88}/></div></div>
            <section className="home-brand-showcase" aria-label="Présentation des fonctionnalités WINNER">
              <div className="home-brand-art"><img src="/winner-pwa-icon.webp" alt="Logo WINNER IA" loading="eager"/></div>
              <div className="home-feature-marquee">
                <button className="home-marquee-action" onClick={()=>go('ad')}>Créer maintenant <ArrowRight size={15}/></button>
                <div className="home-marquee-window" aria-label="Fonctionnalités WINNER">
                  <div className="home-marquee-track">
                    {[0,1].map(copy=><div className="home-marquee-group" key={copy} aria-hidden={copy===1}>{promoTexts.map((item,index)=><span className="home-marquee-item" key={item}>{item}<i>✦</i></span>)}</div>)}
                  </div>
                </div>
              </div>
            </section>
            <div className="section-heading left"><h2>Que souhaitez-vous créer ?</h2><p>Choisissez votre espace de création.</p></div>
            <div className="quick-grid four-grid">
              <button onClick={()=>go('ad')}><Zap/><b>Créer une publicité</b><span>Vidéo promotionnelle</span><ArrowRight size={15}/></button>
              <button onClick={()=>go('video')}><Clapperboard/><b>Créer une vidéo avec IA</b><span>Vidéos pour les réseaux</span><ArrowRight size={15}/></button>
              <button onClick={()=>go('image')}><ImageIcon/><b>Créer une image</b><span>Visuels et affiches</span><ArrowRight size={15}/></button>
              <button onClick={()=>go('influencers')}><Sparkles/><b>Créer une influenceuse IA</b><span>Personnages et packs de vues</span><ArrowRight size={15}/></button>
              <button onClick={()=>go('music')}><Music2/><b>Créer une musique</b><span>Chansons et audio</span><ArrowRight size={15}/></button>
            </div>
          </>}
          {page==='influencers'&&<InfluencerStudio credits={credits} providers={providers} models={models} planCode={entitlements?.plan_code||'free'} setNotice={setNotice} onCreditsChanged={async()=>{if(!supabase||!session)return;const {data}=await supabase.from('credit_wallets').select('balance').eq('user_id',session.user.id).maybeSingle();setCredits(Number(data?.balance||0));}} onNavigate={(next)=>go(next)}/>}
          {(page==='video'||page==='ad'||page==='image'||page==='music'||page==='voice')&&<Studio key={page} kind={page} title={titles[page]} credits={credits} providers={providers} models={models} planCode={entitlements?.plan_code||'free'} planFeatures={entitlements?.features||{}} setNotice={setNotice} onRecharge={()=>go('wallet')}/>}
          {page==='library'&&<section className="library-section"><div className="library-toolbar"><div><span className="eyebrow">VOS CONTENUS PRIVÉS</span><h2>Vos créations</h2><p>Retrouvez ici toutes vos créations terminées.</p></div><div className="library-toolbar-actions"><button className="btn-primary" onClick={()=>go('home')}><Plus size={16}/> Créer nouveau</button></div></div>{libraryBusy?<div className="empty-state"><Sparkles/><p>Chargement de votre bibliothèque…</p></div>:libraryAssets.length===0?<div className="empty-state"><Library size={38}/><h2>Votre bibliothèque est prête</h2><p>Vos vidéos, images et musiques apparaîtront ici dès qu'une génération sera terminée et enregistrée.</p></div>:<div className="library-grid">{libraryAssets.map(asset=><article className="library-card" key={asset.id}><div className="library-preview">{asset.signedUrl&&asset.asset_type==='image'?<img src={asset.signedUrl} alt="Création WINNER"/>:asset.signedUrl&&asset.asset_type==='video'?<video src={asset.signedUrl} controls preload="metadata"/>:<div className="library-audio"><AudioLines size={34}/>{asset.signedUrl&&<audio src={asset.signedUrl} controls preload="metadata"/>}</div>}</div><div className="library-meta">{asset.signedUrl?<a className="btn-outline download-link" href={asset.downloadUrl||asset.signedUrl} target="_blank" rel="noreferrer" download><Download size={14}/> Télécharger</a>:<small>Fichier indisponible</small>}</div></article>)}</div>}</section>}
          {page==='wallet'&&<div className="wallet-page"><div className="wallet-hero"><div><span>Votre portefeuille unique</span><strong>{money(credits)} crédits</strong><small>Achats et abonnements alimentent ce même solde.</small></div><Wallet size={48}/></div><form className="buy-credits" onInvalid={()=>setNotice("Vérifie les champs obligatoires, notamment l’adresse e-mail.")} onSubmit={e=>{e.preventDefault();startSasPayPayment({purpose:'credit_purchase',credits:Number(walletAmount),customer_email:checkoutEmail.trim()});}}><h2>Acheter des crédits</h2><p className="wallet-helper">Choisissez un pack ou personnalisez votre recharge.</p><label>Adresse email<input type="email" value={checkoutEmail} onChange={e=>setCheckoutEmail(e.target.value)} autoComplete="email" required placeholder="vous@exemple.com"/></label><div className="credit-packs">{[{n:100,p:5000},{n:250,p:12500},{n:500,p:25000},{n:1000,p:50000}].map(x=><button type="button" key={x.n} className={Number(walletAmount)===x.n?'selected':''} onClick={()=>setWalletAmount(String(x.n))}><b>{money(x.n)} crédits</b><span>{money(x.p)} FCFA</span></button>)}</div><label>Montant personnalisé (crédits)<input type="number" min="10" step="10" value={walletAmount} onChange={e=>setWalletAmount(e.target.value)}/></label><label>Prestataire de paiement<select value={paymentProvider} onChange={e=>{setPaymentProvider(e.target.value as 'saspay'|'paydunya_softpay');setPaymentMethod('');setPaymentOtp('');}}><option value="saspay">SasPay · principal</option><option value="paydunya_softpay">PayDunya SoftPay · secours</option></select></label>{paymentProvider==='saspay'&&<><div className="payment-method-row"><label>Pays<select value={paymentCountry} onChange={e=>{setPaymentCountry(e.target.value);setPaymentMethod("");setPaymentOtp("");}}>{paymentCountries.map((c:any)=><option key={c.code} value={c.code}>{countryFlags[c.code]||'🌍'} {c.name}</option>)}</select></label><label>Moyen de paiement<select value={paymentMethod} onChange={e=>{setPaymentMethod(e.target.value);setPaymentOtp("");}} required><option value="">Choisir</option>{currentPaymentMethods.map((m:any)=><option key={m.alias} value={m.alias}>{m.name}</option>)}</select></label>{selectedPaymentMethod?.otp_required&&<label>Code OTP de prévalidation<input type="text" value={paymentOtp} onChange={e=>setPaymentOtp(e.target.value)} placeholder="Code obtenu après la procédure USSD" required/><small>{selectedPaymentMethod.otp_instructions||'Effectue la procédure USSD indiquée par ton opérateur, puis saisis le code obtenu.'}</small></label>}<label>Numéro de téléphone<input type="tel" value={paymentPhone} onChange={e=>setPaymentPhone(e.target.value)} placeholder={paymentCountry==='BJ'?'+229 01 XX XX XX XX':'+indicatif numéro'} required/>{paymentCountry==='BJ'&&<small>Au Bénin, le numéro doit contenir 10 chiffres et commencer par 01.</small>}</label></div>{paymentCatalogLoading&&<small>Chargement du catalogue SasPay…</small>}{paymentCatalogError&&<small>{paymentCatalogError}</small>}</>}{paymentProvider==='paydunya_softpay'&&<div className="payment-method-row"><label>Opérateur Mobile Money (secours)<select value={paymentMethod} onChange={e=>setPaymentMethod(e.target.value)} required><option value="">Choisir</option><option value="t_money_togo">T-Money · Togo</option><option value="moov_togo">Moov Money · Togo</option></select></label><label>Numéro de téléphone<input type="tel" value={paymentPhone} onChange={e=>setPaymentPhone(e.target.value)} placeholder="Ex. 90 00 00 00" required/><small>PayDunya SoftPay traite le paiement sans quitter WINNER. Confirme la demande sur ton téléphone.</small></label></div>}<div className="wallet-price">Montant de base : <strong>{money(Math.max(0,Number(walletAmount)||0)*50)} FCFA</strong></div><div className="wallet-price">Taux : 1 crédit = <strong>50 FCFA</strong></div><button className="btn-primary" type="submit" disabled={paymentBusy||!Number.isFinite(Number(walletAmount))||Number(walletAmount)<10||(paymentProvider==='saspay'&&!paymentMethod)||(paymentProvider==='paydunya_softpay'&&(!paymentMethod||!paymentPhone.trim()))}>{paymentBusy?'Préparation du paiement…':'Acheter'} <ArrowRight size={16}/></button><small>Le paiement est demandé depuis WINNER. {paymentProvider==='saspay'?'SasPay est le prestataire principal. Valide la notification Mobile Money ; WINNER vérifie ensuite la transaction avant tout crédit.':'PayDunya SoftPay est le prestataire de secours. Valide la notification T-Money ou Moov ; WINNER vérifie la transaction avant tout crédit.'}</small></form></div>}{page==='plans'&&<section className="plans-page"><div className="plans-intro"><span className="eyebrow">CHOISISSEZ VOTRE FORMULE</span><h2>Un forfait adapté à votre création</h2><p>Choisissez votre abonnement. Vos coordonnées seront demandées à l'étape suivante.</p></div><div className="plan-grid">{plans.map((plan)=><article className="plan-card" key={plan.id}><span>{plan.name}</span><strong>{money(Number(plan.price_minor)/100)} F <small>/ mois</small></strong><b>{money(Number(plan.included_credits))} crédits inclus</b><p>{plan.features?.description||'Accès aux studios de création WINNER.'}</p><ul><li>{plan.features?.max_video_resolution||'480p'} maximum</li><li>Vidéo jusqu’à {Math.round(Number(plan.features?.max_video_duration_seconds||30)/60*10)/10} minute(s)</li><li>{plan.features?.premium_models?'Tous les modèles IA':'Modèles sélectionnés'}</li></ul><button className="btn-primary" disabled={paymentBusy} onClick={()=>{setSelectedPlan(plan);setCheckoutName(userName||session?.user.user_metadata?.display_name||'');setCheckoutEmail(session?.user.email||'');setSubscriptionConsentOpen(true);}}>Choisir cet abonnement <ArrowRight size={16}/></button></article>)}</div></section>}
{page==='subscription-checkout'&&<section className="subscription-checkout"><div className="checkout-plan"><span className="eyebrow">VOTRE FORFAIT</span><h2>{selectedPlan?.name||'Abonnement WINNER'}</h2><strong>{selectedPlan?money(Number(selectedPlan.price_minor)/100)+' FCFA / mois':'Choisissez un forfait'}</strong><p>{selectedPlan?money(Number(selectedPlan.included_credits))+' crédits seront ajoutés à votre portefeuille unique après confirmation du paiement.':'Retournez aux abonnements pour sélectionner un forfait.'}</p></div><form className="checkout-form" onInvalid={()=>setNotice("Vérifie les champs obligatoires, notamment ton nom et ton adresse e-mail.")} onSubmit={e=>{e.preventDefault();if(!selectedPlan){setNotice('Sélectionnez un forfait.');return;}startSasPayPayment({purpose:'subscription',plan_id:selectedPlan.id,customer_name:checkoutName.trim(),customer_email:checkoutEmail.trim()});}}><h2>Vos coordonnées de paiement</h2><p>{paymentProvider==='saspay'?'La demande de confirmation sera envoyée sur votre téléphone.':'Vous serez redirigé vers la page de paiement sécurisée PayDunya.'}</p><label>Nom complet<input value={checkoutName} onChange={e=>setCheckoutName(e.target.value)} autoComplete="name" required placeholder="Votre nom et prénom"/></label><label>Adresse email<input type="email" value={checkoutEmail} onChange={e=>setCheckoutEmail(e.target.value)} autoComplete="email" required placeholder="vous@exemple.com"/></label><label>Prestataire de paiement<select value={paymentProvider} onChange={e=>{setPaymentProvider(e.target.value as 'saspay'|'paydunya_softpay');setPaymentMethod('');setPaymentOtp('');}}><option value="saspay">SasPay · principal</option><option value="paydunya_softpay">PayDunya SoftPay · secours</option></select></label>{paymentProvider==='saspay'&&<><div className="payment-method-row"><label>Pays<select value={paymentCountry} onChange={e=>{setPaymentCountry(e.target.value);setPaymentMethod("");setPaymentOtp("");}}>{paymentCountries.map((c:any)=><option key={c.code} value={c.code}>{countryFlags[c.code]||'🌍'} {c.name}</option>)}</select></label><label>Moyen de paiement<select value={paymentMethod} onChange={e=>{setPaymentMethod(e.target.value);setPaymentOtp("");}} required><option value="">Choisir</option>{currentPaymentMethods.map((m:any)=><option key={m.alias} value={m.alias}>{m.name}</option>)}</select></label>{selectedPaymentMethod?.otp_required&&<label>Code OTP de prévalidation<input type="text" value={paymentOtp} onChange={e=>setPaymentOtp(e.target.value)} placeholder="Code obtenu après la procédure USSD" required/><small>{selectedPaymentMethod.otp_instructions||'Effectue la procédure USSD indiquée par ton opérateur, puis saisis le code obtenu.'}</small></label>}<label>Numéro de téléphone<input type="tel" value={paymentPhone} onChange={e=>setPaymentPhone(e.target.value)} autoComplete="tel" placeholder={paymentCountry==='BJ'?'+229 01 XX XX XX XX':'+indicatif numéro'} required/>{paymentCountry==='BJ'&&<small>Au Bénin, le numéro doit contenir 10 chiffres et commencer par 01.</small>}</label></div>{paymentCatalogLoading&&<small>Chargement du catalogue SasPay…</small>}{paymentCatalogError&&<small>{paymentCatalogError}</small>}{!paymentCatalogLoading&&!paymentCatalogError&&!(paymentCatalog?.methods_by_country?.[paymentCountry]||[]).length&&<small>Aucun opérateur n’est encore configuré pour ce pays dans les accès marchand SasPay.</small>}</>}{paymentProvider==='paydunya_softpay'&&<div className="payment-method-row"><label>Opérateur Mobile Money (secours)<select value={paymentMethod} onChange={e=>setPaymentMethod(e.target.value)} required><option value="">Choisir</option><option value="t_money_togo">T-Money · Togo</option><option value="moov_togo">Moov Money · Togo</option></select></label><label>Numéro de téléphone<input type="tel" value={paymentPhone} onChange={e=>setPaymentPhone(e.target.value)} placeholder="Ex. 90 00 00 00" required/><small>PayDunya SoftPay traite le paiement sans quitter WINNER. Confirme la demande sur ton téléphone.</small></label></div>}<button className="btn-primary" type="submit" disabled={paymentBusy||!selectedPlan||(paymentProvider==='saspay'&&!paymentMethod)}>{paymentBusy?'Préparation du paiement…':'Acheter'} <ArrowRight size={16}/></button><small>{paymentProvider==='saspay'?'SasPay est le prestataire principal. Votre abonnement sera activé après confirmation du paiement.':'PayDunya SoftPay est le prestataire de secours. Votre abonnement sera activé après confirmation du paiement.'}</small></form></section>}{page==='profile'&&<section className="profile-page"><div className="profile-hero-card"><div className="profile-avatar-large">{userName.trim().split(/\s+/).slice(0,2).map((part:string)=>part[0]||'').join('').toUpperCase()}</div><div className="profile-hero-info"><span className="eyebrow">VOTRE COMPTE WINNER</span><h2>{userName}</h2><p>{session.user.email}</p><small>Membre depuis le {new Date(session.user.created_at).toLocaleDateString('fr-FR')}</small></div><div className="profile-balance"><span>Portefeuille</span><strong>{money(credits)} crédits</strong></div></div><div className="profile-tabs"><button className={profileTab==='info'?'selected':''} onClick={()=>setProfileTab('info')}>Informations</button><button className={profileTab==='purchases'?'selected':''} onClick={()=>setProfileTab('purchases')}>Historique des achats</button><button className={profileTab==='subscriptions'?'selected':''} onClick={()=>setProfileTab('subscriptions')}>Historique des abonnements</button></div>{profileTab==='info'?<form className="settings-card" onSubmit={saveProfile}><h2>Informations personnelles</h2><label>Nom<input value={profileName} onChange={e=>setProfileName(e.target.value)} required/></label><label>Adresse email<input value={session.user.email||''} disabled/></label><button className="btn-primary">Enregistrer les modifications</button></form>:profileTab==='purchases'?<div className="settings-card history-card"><h2>Historique de vos achats</h2>{purchaseHistory.length===0?<div className="empty-state compact"><Wallet/><p>Aucun achat enregistré pour le moment.</p></div>:purchaseHistory.map(item=><article className="history-row" key={item.id}><div><b>{item.purpose==='credit_purchase'?'Achat de crédits':item.purpose==='subscription'?'Paiement abonnement':'Paiement WINNER'}</b><small>{new Date(item.created_at).toLocaleString('fr-FR')} · {item.provider||'Paiement'}</small></div><div><strong>{money(Number(item.amount_minor||0))} {String(item.currency||'XOF').trim()}</strong><small className={'history-status '+(item.status==='succeeded'?'ok':'')}>{item.status==='succeeded'?'Confirmé':item.status==='pending'?'En attente':item.status==='failed'?'Échoué':item.status}</small></div></article>)}</div>:<div className="settings-card history-card"><h2>Historique des abonnements</h2>{subscriptionHistory.length===0?<div className="empty-state compact"><Zap/><p>Aucun abonnement enregistré pour le moment.</p></div>:subscriptionHistory.map(item=><article className="history-row" key={item.id}><div><b>{item.subscription_plans?.name||'Abonnement WINNER'}</b><small>Début : {item.current_period_start?new Date(item.current_period_start).toLocaleDateString('fr-FR'):'—'}</small></div><div><strong>{item.current_period_end?'Jusqu’au '+new Date(item.current_period_end).toLocaleDateString('fr-FR'):'Période non définie'}</strong><small className={'history-status '+(item.status==='active'?'ok':'')}>{item.cancel_at_period_end?'Annulation programmée':item.status==='active'?'Actif':item.status}</small>{item.status==='active'&&!item.cancel_at_period_end&&<button className="btn-outline subscription-cancel-button" onClick={()=>cancelSubscription(item.id)}>Annuler à tout moment</button>}</div></article>)}</div>}</section>}
          {page==='settings'&&<div className="settings-card"><h2>Paramètres du compte</h2><div><span>Adresse email</span><strong>{session.user.email}</strong></div><div><span>Authentification</span><strong>Email et mot de passe</strong></div><div><span>Portefeuille</span><strong>Un seul solde de crédits</strong></div><button className="btn-outline" onClick={()=>go('profile')}>Modifier mon profil</button></div>}
          {page==='legal'&&<div className="settings-card legal-card"><h2>Informations légales WINNER</h2><h3>Conditions d'utilisation</h3><p>Les utilisateurs doivent disposer des droits nécessaires sur les textes, images, vidéos et fichiers qu'ils importent. Les contenus générés doivent respecter les lois applicables et les droits des tiers.</p><h3>Confidentialité</h3><p>WINNER utilise les informations de compte pour fournir le service, sécuriser les accès et gérer les créations. Les fichiers et données personnelles ne sont pas rendus publics sans action de l'utilisateur.</p><h3>Mentions légales</h3><p>WINNER — plateforme de création assistée par intelligence artificielle. Les coordonnées de l'éditeur seront complétées avant l'ouverture commerciale.</p><p>Contact : contact@getwinner.com</p></div>}
        </div>
      </div>
    </div>}
    {legalOpen&&<div className="modal-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)setLegalOpen(false)}}><div className="auth-modal legal-modal"><button className="modal-close" onClick={()=>setLegalOpen(false)}><X/></button><div className="eyebrow">INFORMATIONS WINNER</div><h2>Conditions et confidentialité</h2><h3>Conditions d'utilisation</h3><p>Vous devez disposer des droits nécessaires sur les textes, images, vidéos et fichiers importés. Les contenus générés doivent respecter les lois applicables et les droits des tiers.</p><h3>Politique de confidentialité</h3><p>WINNER utilise les données du compte pour fournir le service, sécuriser les accès et gérer les créations. Les créations privées ne sont pas rendues publiques sans action de l'utilisateur.</p><h3>Mentions légales</h3><p>WINNER est une plateforme de création assistée par intelligence artificielle. Les coordonnées de l'éditeur seront complétées avant l'ouverture commerciale.</p><p>Contact : contact@getwinner.com</p><button className="btn-primary" onClick={()=>setLegalOpen(false)}>Fermer</button></div></div>}
    {subscriptionConsentOpen&&selectedPlan&&<div className="modal-backdrop subscription-consent-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)setSubscriptionConsentOpen(false);}}><section className="subscription-consent-modal"><button className="modal-close" onClick={()=>setSubscriptionConsentOpen(false)}><X/></button><div className="consent-icon"><ShieldCheck size={28}/></div><span className="eyebrow">AVANT DE CONTINUER</span><h2>Votre abonnement, en toute liberté</h2><p>Vous pouvez demander l’annulation de votre abonnement à tout moment depuis votre profil. Votre accès reste valable jusqu’à la fin de la période déjà payée.</p><div className="consent-plan-summary"><strong>{selectedPlan.name}</strong><b>{money(Number(selectedPlan.price_minor)/100)} FCFA / mois</b></div><button className="btn-primary" onClick={()=>{setSubscriptionConsentOpen(false);setPageHistory(h=>[...h,'plans']);setPage('subscription-checkout');}}>OK, continuer vers le paiement <ArrowRight size={16}/></button><button className="btn-outline" onClick={()=>setSubscriptionConsentOpen(false)}>Retour</button></section></div>}{authOpen&&<div className="modal-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)setAuthOpen(false)}}><div className="auth-modal"><button className="modal-close" onClick={()=>setAuthOpen(false)}><X/></button><div className="auth-logo"><span className="brand-mark">W</span></div><div className="eyebrow">BIENVENUE CHEZ WINNER</div><h2>{authMode==='signup'?'Créez votre compte':'Heureux de vous revoir'}</h2><p>{authMode==='signup'?'Un seul compte pour tous vos studios créatifs.':'Connectez-vous pour retrouver vos créations.'}</p><form onSubmit={submitAuth}>{authMode==='signup'&&<label>Nom complet<input value={displayName} onChange={e=>setDisplayName(e.target.value)} placeholder="Votre nom" required/></label>}<label>Adresse email<input type="email" value={email} onChange={e=>setEmail(e.target.value)} placeholder="vous@exemple.com" required/></label><label>Mot de passe<input type="password" value={password} onChange={e=>setPassword(e.target.value)} placeholder="8 caractères minimum" required minLength={8}/></label>{authMode==='signup'&&<label>Confirmer le mot de passe<input type="password" value={confirm} onChange={e=>setConfirm(e.target.value)} placeholder="Répétez le mot de passe" required minLength={8}/></label>}{authError&&<div className="auth-error">{authError}</div>}<button className="btn-primary auth-submit" disabled={authBusy}>{authBusy?'Veuillez patienter…':authMode==='signup'?'Créer mon compte':'Se connecter'} <ArrowRight size={16}/></button></form><div className="auth-switch">{authMode==='signup'?'Vous avez déjà un compte ?':'Vous n’avez pas de compte ?'} <button onClick={()=>{setAuthMode(authMode==='signup'?'login':'signup');setAuthError('')}}>{authMode==='signup'?'Connexion':'Créer un compte'}</button></div><small className="auth-terms">En continuant, vous acceptez les conditions d'utilisation et la politique de confidentialité de WINNER.</small></div></div>}
  </div>;
}


function InfluencerStudio({credits,providers,models,planCode,setNotice,onCreditsChanged,onNavigate}:{credits:number;providers:Provider[];models:Model[];planCode:string;setNotice:(s:string)=>void;onCreditsChanged:()=>Promise<void>;onNavigate:(page:'ad'|'video'|'image'|'music')=>void}){
  type SavedInfluencer={id:string;name:string;description:string|null;image_path:string;created_at:string;created_by_model_id?:string|null;provider_id?:string|null;reference_prompt?:string|null;signedUrl?:string;assets?:any[]};
  const [items,setItems]=useState<SavedInfluencer[]>([]);
  const [selectedId,setSelectedId]=useState('');
  const [name,setName]=useState('');
  const [prompt,setPrompt]=useState('');
  const [providerId,setProviderId]=useState('');
  const [modelId,setModelId]=useState('');
  const [quoteCredits,setQuoteCredits]=useState(0);
  const [quoteBusy,setQuoteBusy]=useState(false);
  const [busy,setBusy]=useState(false);
  const [assistantBusy,setAssistantBusy]=useState(false);
  const [assistantRequest,setAssistantRequest]=useState('');
  const [error,setError]=useState('');
  const [packProgress,setPackProgress]=useState('');
  const planRank=(code:string)=>({free:0,creator:1,pro:2,studio:3}[code]??0);
  const imageModels=useMemo(()=>models.filter(m=>m.modality==='image'&&m.status==='active'&&planRank(planCode)>=planRank(m.minimum_plan||String(m.capabilities?.minimum_plan||'free'))&&providers.some(p=>p.id===m.provider_id&&p.status==='active')),[models,providers,planCode]);
  const providerOptions=useMemo(()=>providers.filter(p=>imageModels.some(m=>m.provider_id===p.id)),[providers,imageModels]);
  const selectedProvider=providerOptions.find(p=>p.id===providerId);
  const availableModels=imageModels.filter(m=>m.provider_id===providerId);
  const selectedModel=availableModels.find(m=>m.id===modelId);
  const selected=items.find(x=>x.id===selectedId);
  const viewPack=[
    {type:'front',label:'Vue de face',prompt:'front full-body view, standing naturally, face clearly visible'},
    {type:'back',label:'Vue de dos',prompt:'full-body back view, same outfit and same hairstyle, facing away from camera'},
    {type:'left_profile',label:'Profil gauche',prompt:'left side profile, face turned exactly 90 degrees, same identity'},
    {type:'right_profile',label:'Profil droit',prompt:'right side profile, face turned exactly 90 degrees, same identity'},
    {type:'portrait',label:'Portrait du visage',prompt:'close-up portrait, shoulders and face, neutral expression'},
    {type:'expression',label:'Expressions',prompt:'three-quarter portrait with a natural friendly smile and expressive eyes'},
    {type:'pose',label:'Pose complète',prompt:'full-body editorial pose, confident natural posture'}
  ];
  const canUseReference=!!(selectedModel?.capabilities?.image_input||selectedModel?.capabilities?.supports_image_reference);
  const load=async()=>{
    if(!supabase)return;
    const {data:{user}}=await supabase.auth.getUser();
    if(!user)return;
    const {data,error:loadError}=await supabase.from('ai_influencers').select('id,name,description,image_path,created_at,created_by_model_id,provider_id,reference_prompt').eq('user_id',user.id).order('created_at',{ascending:false});
    if(loadError){setError(loadError.message);return;}
    const rows=await Promise.all((data||[]).map(async item=>{
      const [{data:link},{data:assets}]=await Promise.all([
        supabase!.storage.from('winner-creations').createSignedUrl(item.image_path,3600),
        supabase!.from('ai_influencer_assets').select('id,view_type,object_path,generation_job_id,model_id,provider_id,created_at,is_primary').eq('influencer_id',item.id).eq('user_id',user.id).order('created_at',{ascending:true})
      ]);
      const signedAssets=await Promise.all((assets||[]).map(async asset=>{
        const {data:assetLink}=await supabase!.storage.from('winner-creations').createSignedUrl(asset.object_path,3600);
        return {...asset,signedUrl:assetLink?.signedUrl};
      }));
      return {...item,signedUrl:link?.signedUrl,assets:signedAssets};
    }));
    setItems(rows);
    setSelectedId(current=>current||rows[0]?.id||'');
  };
  useEffect(()=>{void load();},[]);
  useEffect(()=>{
    if(!providerId&&providerOptions.length){
      const preferred=providerOptions.find(p=>p.code==='higgsfield')||providerOptions[0];
      setProviderId(preferred.id);
    }
  },[providerId,providerOptions]);
  useEffect(()=>{
    if(!availableModels.length){setModelId('');return;}
    if(!availableModels.some(m=>m.id===modelId)){
      const preferred=availableModels.find(m=>m.code==='higgsfield_ai_influencer')||availableModels.find(m=>m.capabilities?.image_input||m.capabilities?.supports_image_reference)||availableModels[0];
      setModelId(preferred.id);
    }
  },[providerId,availableModels,modelId]);
  useEffect(()=>{
    if(!selectedModel||!supabase){setQuoteCredits(0);setQuoteBusy(false);return;}
    let alive=true;setQuoteBusy(true);
    Promise.resolve(supabase.rpc('quote_generation_credits',{p_model_id:selectedModel.id,p_duration_seconds:1,p_resolution:'any',p_parameters:{generation_type:'image',influencer_studio:true}}))
      .then(({data,error:quoteError})=>{
        if(!alive)return;
        const row=Array.isArray(data)?data[0]:data;
        setQuoteCredits(!quoteError&&row?Number(row.credits||0):0);
        setQuoteBusy(false);
      })
      .catch((error:unknown)=>{
        if(!alive)return;
        console.error('Influencer Studio pricing failed:',error);
        setQuoteCredits(0);
        setQuoteBusy(false);
      });
    return()=>{alive=false;};
  },[selectedModel?.id]);
  const runGeneration=async(textPrompt:string,referenceUrl?:string)=>{
    if(!supabase||!selectedModel)throw new Error('Sélectionnez un modèle d’image disponible.');
    const {data:{user}}=await supabase.auth.getUser();
    if(!user)throw new Error('Reconnectez-vous pour créer une influenceuse IA.');
    const {data:quoteData,error:quoteError}=await supabase.rpc('quote_generation_credits',{p_model_id:selectedModel.id,p_duration_seconds:1,p_resolution:'any',p_parameters:{generation_type:'image',influencer_studio:true}});
    const quote=Array.isArray(quoteData)?quoteData[0]:quoteData;
    if(quoteError||!quote)throw new Error('Le tarif de ce modèle n’est pas configuré.');
    if(credits<Number(quote.credits))throw new Error('Crédits insuffisants : '+Number(quote.credits)+' nécessaires pour cette image.');
    const parameters:Record<string,any>={};
    if(selectedModel.code==='higgsfield_ai_influencer'){
      parameters.tier='normal';parameters.selection={gender:['female']};
      if(referenceUrl)parameters.image_url=referenceUrl;
    }else if(referenceUrl){
      parameters.image_urls=[referenceUrl];
    }
    const {data:started,error:startError}=await supabase.functions.invoke('generation-start',{body:{
      model_id:selectedModel.id,prompt:textPrompt,duration_seconds:1,resolution:'any',aspect_ratio:String(selectedModel.capabilities?.fixed_aspect_ratio||'9:16'),
      idempotency_key:crypto.randomUUID(),parameters,generation_type:'image',pricing_context:'influencer_studio'
    }});
    if(startError||started?.error||!started?.job_id)throw new Error(started?.message||started?.error||startError?.message||'Impossible de lancer la génération.');
    for(let attempt=0;attempt<90;attempt++){
      await new Promise(resolve=>window.setTimeout(resolve,5000));
      const {data:status,error:statusError}=await supabase.functions.invoke('generation-status',{body:{job_id:started.job_id}});
      if(statusError)continue;
      if(status?.status==='refunded')throw new Error(status.error_message||'La génération a échoué. Les crédits ont été restitués.');
      if(status?.status==='succeeded'){
        const asset=status.assets?.find((x:any)=>x.asset_type==='image')||status.assets?.[0];
        if(!asset?.object_path)throw new Error('La génération est terminée, mais le fichier image est introuvable.');
        return {asset,jobId:started.job_id};
      }
    }
    throw new Error('La génération prend plus de temps que prévu. Consultez Ma bibliothèque dans quelques instants.');
  };
  const createInfluencer=async()=>{
    if(!name.trim()||name.trim().length<2){setError('Donnez un nom de deux caractères minimum à votre personnage.');return;}
    if(prompt.trim().length<10){setError('Décrivez suffisamment le visage, les cheveux, le style et l’apparence du personnage.');return;}
    if(!selectedModel){setError('Aucun modèle d’image actif n’est disponible avec votre formule.');return;}
    if(quoteBusy||!quoteCredits)return;
    if(credits<quoteCredits){setError('Crédits insuffisants : '+quoteCredits+' nécessaires.');return;}
    setBusy(true);setError('');setNotice('Création de votre personnage IA en cours…');
    try{
      const {asset,jobId}=await runGeneration(prompt.trim());
      const {data:{user}}=await supabase!.auth.getUser();
      if(!user)throw new Error('Session expirée après la génération.');
      const {data:saved,error:saveError}=await supabase!.from('ai_influencers').insert({
        user_id:user.id,name:name.trim(),description:prompt.trim(),image_path:asset.object_path,
        created_by_model_id:selectedModel.id,provider_id:selectedModel.provider_id,reference_prompt:prompt.trim()
      }).select('id,name,description,image_path,created_at,created_by_model_id,provider_id').single();
      if(saveError||!saved)throw new Error('Image créée, mais impossible d’enregistrer le personnage : '+(saveError?.message||'erreur inconnue'));
      const {error:assetError}=await supabase!.from('ai_influencer_assets').insert({
        influencer_id:saved.id,user_id:user.id,view_type:'portrait',generation_job_id:jobId,
        model_id:selectedModel.id,provider_id:selectedModel.provider_id,object_path:asset.object_path,is_primary:true,prompt:prompt.trim()
      });
      if(assetError)setNotice('Personnage enregistré. La fiche principale est disponible, mais son historique de vues n’a pas pu être créé.');
      setName('');await load();setSelectedId(saved.id);await onCreditsChanged();
      setNotice('Votre influenceuse IA « '+saved.name+' » a été créée et enregistrée. Vous pouvez maintenant générer son pack de vues.');
    }catch(e){setError(e instanceof Error?e.message:'Une erreur est survenue pendant la création.');}
    finally{setBusy(false);}
  };
  const generatePack=async()=>{
    if(!selected||!selected.signedUrl||!selectedModel)return;
    if(!canUseReference){setError('Choisissez un modèle d’image qui accepte les images de référence pour conserver le même personnage.');return;}
    const total=quoteCredits*viewPack.length;
    if(credits<total){setError('Le pack complet nécessite environ '+total+' crédits. Votre solde est de '+credits+' crédits.');return;}
    setBusy(true);setError('');setPackProgress('Préparation du pack…');
    let completed=0;
    try{
      const {data:{user}}=await supabase!.auth.getUser();
      if(!user)throw new Error('Reconnectez-vous.');
      for(const view of viewPack){
        setPackProgress('Génération '+(completed+1)+'/'+viewPack.length+' : '+view.label);
        const viewPrompt='Use the supplied reference image as the exact same adult AI character. Preserve the same face identity, facial proportions, skin tone, eye shape, hairstyle, hair color, body proportions and overall appearance. Do not redesign or replace the person. Generate one clean consistent character reference image. Requested view: '+view.prompt+'. Original character description: '+(selected.reference_prompt||selected.description||selected.name);
        const {asset,jobId}=await runGeneration(viewPrompt,selected.signedUrl);
        const {error:insertError}=await supabase!.from('ai_influencer_assets').insert({
          influencer_id:selected.id,user_id:user.id,view_type:view.type,generation_job_id:jobId,
          model_id:selectedModel.id,provider_id:selectedModel.provider_id,object_path:asset.object_path,is_primary:false,prompt:viewPrompt
        });
        if(insertError)throw new Error(view.label+' créée mais non enregistrée dans la fiche : '+insertError.message);
        completed++;
        await onCreditsChanged();
      }
      await load();setNotice('Pack terminé : '+completed+' vues supplémentaires ont été ajoutées à « '+selected.name+' ».');
    }catch(e){await load();setError((e instanceof Error?e.message:'Erreur pendant le pack')+' '+completed+' vue(s) sur '+viewPack.length+' terminée(s). Les générations terminées restent enregistrées et facturées individuellement.');}
    finally{setBusy(false);setPackProgress('');await onCreditsChanged();}
  };
  const askAssistant=async()=>{
    if(!assistantRequest.trim()||assistantBusy||!supabase)return;
    setAssistantBusy(true);setError('');
    try{
      const {data,error:invokeError}=await supabase.functions.invoke('creation-advisor',{body:{messages:[
        {role:'user',content:'Aide-moi à concevoir une influenceuse IA adulte, originale et cohérente. Voici mon idée : '+assistantRequest.trim()+'. Rédige un prompt détaillé prêt à utiliser pour générer son portrait de référence, en français, sans nommer une personne réelle.'}
      ]}});
      if(invokeError||!data?.ok||!data?.reply)throw new Error(data?.message||invokeError?.message||'Assistant IA indisponible.');
      setPrompt(String(data.reply).slice(0,4000));setAssistantRequest('');
    }catch(e){setError(e instanceof Error?e.message:'Impossible de contacter l’assistant IA.');}
    finally{setAssistantBusy(false);}
  };
  return <section className="influencer-studio-page">
    <div className="influencer-studio-intro"><span className="eyebrow">PERSONNAGES IA RÉUTILISABLES</span><h2>Créez votre influenceuse. Gardez son identité.</h2><p>Créez un personnage original, construisez sa fiche avec plusieurs angles et réutilisez-le dans vos images, vidéos et publicités.</p><div className="influencer-studio-balance"> <Sparkles size={15}/>{money(credits)} crédits disponibles</div></div>
    <div className="influencer-studio-layout">
      <div className="influencer-create-panel">
        <span className="eyebrow">ÉTAPE 1 · PERSONNAGE</span><h3>Créer une nouvelle influenceuse IA</h3>
        <label>Nom du personnage<input value={name} onChange={e=>setName(e.target.value)} maxLength={60} placeholder="Ex. Mila, Aïcha, Lina…"/></label>
        <label>Fournisseur<select value={providerId} onChange={e=>setProviderId(e.target.value)}><option value="">Sélectionner un fournisseur</option>{providerOptions.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <label>Modèle d’image<select value={modelId} onChange={e=>setModelId(e.target.value)} disabled={!providerId}><option value="">Sélectionner un modèle</option>{availableModels.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
        <label>Description du personnage<textarea value={prompt} onChange={e=>setPrompt(e.target.value)} rows={5} maxLength={4000} placeholder="Décrivez un personnage adulte : visage, teint, cheveux, yeux, silhouette, style vestimentaire, personnalité et univers visuel…"/></label>
        <div className="influencer-assistant"><label>Assistant IA · Aidez-moi à écrire le prompt<input value={assistantRequest} onChange={e=>setAssistantRequest(e.target.value)} placeholder="Ex. Une créatrice de mode africaine, élégante…"/></label><button type="button" className="btn-outline" onClick={askAssistant} disabled={assistantBusy||!assistantRequest.trim()}>{assistantBusy?'L’assistant réfléchit…':'Améliorer mon idée avec l’IA'}</button></div>
        <div className="influencer-price-line"><span>Coût estimé pour le personnage</span><strong>{quoteBusy?'Calcul…':quoteCredits?money(quoteCredits)+' crédits':'Tarif indisponible'}</strong></div>
        <button type="button" className="btn-primary influencer-generate-button" onClick={createInfluencer} disabled={busy||quoteBusy||!quoteCredits||!selectedModel}>{busy?'Génération en cours…':'Créer mon influenceuse IA'} <Sparkles size={16}/></button>
        {error&&<p className="influencer-error">{error}</p>}
        <small>Chaque génération utilise le système normal de réservation et de débit des crédits WINNER.</small>
      </div>
      <div className="influencer-library-panel">
        <div className="influencer-library-heading"><div><span className="eyebrow">VOTRE COLLECTION</span><h3>Mes influenceuses IA</h3></div><span>{items.length} personnage(s)</span></div>
        {items.length===0?<div className="influencer-empty"><Sparkles size={30}/><b>Aucun personnage enregistré</b><p>Créez votre première influenceuse pour commencer votre collection.</p></div>:<div className="influencer-character-grid">{items.map(item=><button type="button" key={item.id} className={selectedId===item.id?'influencer-character-card selected':'influencer-character-card'} onClick={()=>setSelectedId(item.id)}>{item.signedUrl?<img src={item.signedUrl} alt={item.name}/>:<div className="influencer-character-placeholder"><UserRound/></div>}<strong>{item.name}</strong><small>{item.assets?.length||0} vue(s) enregistrée(s)</small></button>)}</div>}
        {selected&&<div className="influencer-selected-detail">
          <div className="influencer-selected-head">{selected.signedUrl?<img src={selected.signedUrl} alt={selected.name}/>:<UserRound/>}<div><span className="eyebrow">FICHE PERSONNAGE</span><h3>{selected.name}</h3><small className="influencer-model-meta">{providers.find(p=>p.id===selected.provider_id)?.name||'Fournisseur'} · {models.find(m=>m.id===selected.created_by_model_id)?.name||'Modèle image'}</small><p>{selected.description||'Personnage IA enregistré'}</p></div></div>
          <div className="influencer-views-grid">{(selected.assets||[]).map(asset=><div key={asset.id} className="influencer-view-card">{asset.signedUrl?<img src={asset.signedUrl} alt={asset.view_type}/>:<div/>}<span>{viewPack.find(v=>v.type===asset.view_type)?.label||asset.view_type}</span></div>)}</div>
          <div className="influencer-pack-controls"><div><b>Pack de cohérence · 7 vues</b><small>{canUseReference?'Le modèle sélectionné accepte une image de référence.':'Sélectionnez un modèle compatible avec les images de référence pour générer le pack.'}</small><small>Estimation : {quoteBusy?'calcul…':money(quoteCredits*viewPack.length)+' crédits au total'}</small></div><button type="button" className="btn-primary" onClick={generatePack} disabled={busy||quoteBusy||!canUseReference||!quoteCredits}>{busy?(packProgress||'Génération…'):'Générer le pack complet'}</button></div>
          <div className="influencer-reuse-actions"><button type="button" className="btn-outline" onClick={()=>onNavigate('image')}>Créer une image</button><button type="button" className="btn-outline" onClick={()=>onNavigate('video')}>Créer une vidéo</button><button type="button" className="btn-outline" onClick={()=>onNavigate('ad')}>Créer une publicité</button></div>
        </div>}
      </div>
    </div>
  </section>;
}

type AdvisorMessage={role:'user'|'assistant';content:string};
function CreationAdvisor({onNavigate}:{onNavigate:(page:'ad'|'video'|'image'|'music')=>void}){
  const [messages,setMessages]=useState<AdvisorMessage[]>([{role:'assistant',content:'Bonjour ! Je suis votre conseiller de création WINNER. Dites-moi ce que vous voulez produire, le résultat recherché, la durée et votre budget. Je comparerai les modèles réellement disponibles et je vous proposerai le meilleur compromis entre qualité et coût.'}]);
  const [input,setInput]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const send=async(textValue:string)=>{const content=textValue.trim();if(!content||busy)return;if(!supabase){setError('Connexion indisponible.');return;}const next=[...messages,{role:'user' as const,content}];setMessages(next);setInput('');setError('');setBusy(true);try{const {data,error:invokeError}=await supabase.functions.invoke('creation-advisor',{body:{messages:next.slice(-6).map(message=>({...message,content:message.content.slice(0,700)}))}});if(invokeError){const context=(invokeError as any).context;const details=context&&typeof context.clone==='function'?await context.clone().json().catch(()=>null):null;throw new Error(details?.message||invokeError.message||'Le conseiller est momentanément indisponible.');}if(!data?.ok||!data?.reply)throw new Error(data?.message||'Le conseiller est momentanément indisponible.');setMessages(current=>[...current,{role:'assistant',content:String(data.reply)}]);}catch(e){setError(e instanceof Error?e.message:'Erreur de connexion au conseiller.');}finally{setBusy(false);}};
  return <section className="advisor-page"><div className="advisor-intro"><span className="eyebrow">CONSEILLER INTELLIGENT WINNER</span><h2>Trouvez le bon modèle, sans dépenser inutilement.</h2><p>Expliquez votre idée. L’assistant compare les fournisseurs, les capacités, les durées et les tarifs du catalogue WINNER.</p></div><div className="advisor-layout"><div className="advisor-chat"><div className="advisor-chat-head"><div className="advisor-avatar"><Sparkles size={20}/></div><div><strong>Assistant de création</strong><small>Recommandations basées sur le catalogue actif</small></div><span className="advisor-online">En ligne</span></div><div className="advisor-messages">{messages.map((message,index)=><div className={'advisor-message '+message.role} key={index}><div className="advisor-message-avatar">{message.role==='assistant'?<Sparkles size={15}/>:<UserRound size={15}/>}</div><p>{message.content}</p></div>)}{busy&&<div className="advisor-typing">Analyse des modèles et des tarifs…</div>}</div>{error&&<p className="advisor-error">{error}</p>}<div className="advisor-suggestions"><button type="button" onClick={()=>send('Je veux créer une publicité vidéo pour vendre un produit avec un petit budget.')}>Publicité économique</button><button type="button" onClick={()=>send('Je veux créer une vidéo dramatique et cinématographique avec plusieurs scènes.')}>Vidéo dramatique</button><button type="button" onClick={()=>send('Je veux créer une image réaliste de produit pour une affiche.')}>Image réaliste</button><button type="button" onClick={()=>send('Je veux créer une musique afrobeat de 3 minutes.')}>Musique 3 minutes</button></div><form className="advisor-input" onSubmit={e=>{e.preventDefault();void send(input);}}><textarea value={input} onChange={e=>setInput(e.target.value)} placeholder="Décrivez ce que vous voulez créer…" rows={2} maxLength={2000}/><button className="btn-primary" disabled={busy||!input.trim()}><ArrowRight size={17}/><span>Envoyer</span></button></form></div><aside className="advisor-side"><h3>Vous pouvez lui demander</h3><ul><li>Quel modèle coûte le moins cher pour mon projet ?</li><li>Quelle IA donne le rendu le plus réaliste ?</li><li>Quel modèle accepte 30 secondes ou plus ?</li><li>Quelle résolution choisir selon mon budget ?</li><li>Comment créer un drame en plusieurs scènes ?</li></ul><div className="advisor-create-actions"><strong>Accéder directement à un studio</strong><button onClick={()=>onNavigate('ad')}>Créer une publicité <ArrowRight size={14}/></button><button onClick={()=>onNavigate('video')}>Créer une vidéo <ArrowRight size={14}/></button><button onClick={()=>onNavigate('image')}>Créer une image <ArrowRight size={14}/></button><button onClick={()=>onNavigate('music')}>Créer une musique <ArrowRight size={14}/></button></div></aside></div></section>;
}

function LayersIcon(){return <span aria-hidden="true">✦</span>;}


function MediaPicker({onSelect,onClose,mediaType='image'}:{onSelect:(url:string,name:string,influencerId?:string)=>void;onClose:()=>void;mediaType?:'image'|'video'}){
  const [tab,setTab]=useState<'generated'|'uploaded'|'influencers'>('generated');
  const [generated,setGenerated]=useState<any[]>([]);
  const [uploaded,setUploaded]=useState<any[]>([]);
  const [influencers,setInfluencers]=useState<any[]>([]);
  const [busy,setBusy]=useState(true);
  const [uploading,setUploading]=useState(false);
  const [error,setError]=useState('');
  const imageMode=mediaType==='image';
  const load=async()=>{
    if(!supabase)return;
    setBusy(true);setError('');
    const {data:{user}}=await supabase.auth.getUser();
    if(!user){setError('Reconnectez-vous pour accéder à votre médiathèque.');setBusy(false);return;}
    const [g,u,inf]=await Promise.all([
      supabase.from('generation_assets').select('id,asset_type,object_path,created_at').eq('user_id',user.id).eq('asset_type',mediaType).order('created_at',{ascending:false}).limit(60),
      supabase.from('user_media_assets').select('id,file_name,object_path,created_at,mime_type').eq('user_id',user.id).eq('media_type',mediaType).eq('source','upload').order('created_at',{ascending:false}).limit(60),
      imageMode?supabase.from('ai_influencers').select('id,name,image_path,created_at').eq('user_id',user.id).order('created_at',{ascending:false}).limit(60):Promise.resolve({data:[],error:null} as any)
    ]);
    const sign=async(rows:any[],pathField='object_path')=>Promise.all((rows||[]).map(async row=>{const {data}=await supabase!.storage.from('winner-creations').createSignedUrl(row[pathField],3600);return {...row,object_path:row[pathField],signedUrl:data?.signedUrl};}));
    setGenerated(await sign(g.data||[]));setUploaded(await sign(u.data||[]));setInfluencers(await sign(inf.data||[],'image_path'));setBusy(false);
    if(g.error||u.error||inf.error)setError('Certaines ressources ne sont pas disponibles.');
  };
  useEffect(()=>{load();},[mediaType]);
  const upload=async(file:File)=>{
    if(!supabase)return;
    if(imageMode?!file.type.startsWith('image/'):!file.type.startsWith('video/')){setError(imageMode?'Choisissez un fichier image.':'Choisissez un fichier vidéo.');return;}
    if(file.size>(imageMode?25:200)*1024*1024){setError(imageMode?'Image trop volumineuse (maximum 25 Mo).':'Vidéo trop volumineuse (maximum 200 Mo).');return;}
    setUploading(true);setError('');
    try{
      const {data:{user}}=await supabase.auth.getUser();if(!user)throw new Error('Reconnectez-vous.');
      const safe=file.name.replace(/[^a-zA-Z0-9._-]/g,'_');
      const path=user.id+'/media/'+crypto.randomUUID()+'-'+safe;
      const {error:upErr}=await supabase.storage.from('winner-creations').upload(path,file,{upsert:false,contentType:file.type});
      if(upErr)throw upErr;
      const {error:dbErr}=await supabase.from('user_media_assets').insert({user_id:user.id,media_type:mediaType,source:'upload',file_name:file.name,object_path:path,mime_type:file.type,size_bytes:file.size});
      if(dbErr)throw dbErr;
      await load();setTab('uploaded');
    }catch(e){setError(e instanceof Error?e.message:'Import impossible.');}
    finally{setUploading(false);}
  };
  const rows=tab==='generated'?generated:tab==='uploaded'?uploaded:influencers;
  const title=imageMode?'Sélectionner une image':'Sélectionner une vidéo';
  return <div className="media-picker-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)onClose();}}><section className="media-picker"><header><div><span className="eyebrow">VOTRE MÉDIATHÈQUE PRIVÉE</span><h2>{title}</h2><p>Choisissez un élément existant ou ajoutez un nouveau fichier</p></div><button type="button" className="icon-btn" onClick={onClose}><X/></button></header><div className="media-picker-tabs"><button type="button" className={tab==='generated'?'selected':''} onClick={()=>setTab('generated')}>{imageMode?'Images':'Vidéos'} générées</button><button type="button" className={tab==='uploaded'?'selected':''} onClick={()=>setTab('uploaded')}>{imageMode?'Images':'Vidéos'} importées</button>{imageMode&&<button type="button" className={tab==='influencers'?'selected':''} onClick={()=>setTab('influencers')}>Mes influenceurs IA</button>}</div><label className="media-upload-cta"><Upload size={19}/><span>{uploading?'Téléversement en cours…':'Téléverser un nouveau fichier'}</span><small>Choisir depuis la galerie ou les fichiers du téléphone</small><input type="file" accept={imageMode?'image/*':'video/*'} onChange={e=>{const file=e.target.files?.[0];if(file)upload(file);e.currentTarget.value='';}} disabled={uploading}/></label>{error&&<p className="media-picker-error">{error}</p>}{busy?<div className="empty-state compact">Chargement de la médiathèque…</div>:rows.length===0?<div className="empty-state compact"><p>{tab==='generated'?(imageMode?'Aucune image générée pour le moment.':'Aucune vidéo générée pour le moment.'):tab==='uploaded'?(imageMode?'Aucune image importée pour le moment.':'Aucune vidéo importée pour le moment.'):'Aucun influenceur IA enregistré pour le moment.'}</p></div>:<div className="media-picker-grid">{rows.map(item=><button type="button" key={item.id} onClick={()=>{if(item.signedUrl)onSelect(item.signedUrl,item.file_name||item.name||title,tab==='influencers'?item.id:undefined);}} disabled={!item.signedUrl}>{imageMode?<img src={item.signedUrl} alt={item.file_name||item.name||title}/>:<video src={item.signedUrl} muted playsInline preload="metadata"/>}<span>{item.file_name||item.name||(imageMode?'Image générée':'Vidéo générée')}</span></button>)}</div>}</section></div>;
}
function Studio({kind,title,credits,providers,models,planCode,planFeatures,setNotice,onRecharge}:{kind:Page;title:string;credits:number;providers:Provider[];models:Model[];planCode:string;planFeatures:Record<string,any>;setNotice:(s:string)=>void;onRecharge:()=>void}){
  const modality=kind==='music'?'music':kind==='image'?'image':kind==='voice'?'audio':'video';
  const eligible=useMemo(()=>models.filter(m=>m.modality===modality&&(kind!=='ad'||!!(m.capabilities?.supports_image_reference||m.capabilities?.supports_reference_media))),[models,modality,kind]);
  const planRank=(code:string)=>({free:0,creator:1,pro:2,studio:3}[code]??0);
  const modelAllowed=(model:Model)=>planRank(planCode)>=planRank(model.minimum_plan||'free');
  const providerOptions=useMemo(()=>providers.filter(p=>eligible.some(m=>m.provider_id===p.id)),[providers,eligible]);
  const [providerId,setProviderId]=useState('');
  const [modelId,setModelId]=useState('');
  const [prompt,setPrompt]=useState('');
  const [duration,setDuration]=useState(kind==='music'?60:kind==='voice'?1:10);
  const [ratio,setRatio]=useState('9:16');
  const [resolution,setResolution]=useState('480p');
  const [file,setFile]=useState<File|null>(null);
  const [videoReferenceUrl,setVideoReferenceUrl]=useState('');
  const [characterImage,setCharacterImage]=useState<File|null>(null);
  const [characterImageUrl,setCharacterImageUrl]=useState('');
  const [productImageUrl,setProductImageUrl]=useState('');
  const [pickerTarget,setPickerTarget]=useState<'character'|'product'|'video'|null>(null);
  const [influencers,setInfluencers]=useState<any[]>([]);
  const [selectedInfluencerId,setSelectedInfluencerId]=useState('');
  const [saveAsInfluencer,setSaveAsInfluencer]=useState(false);
  const [influencerName,setInfluencerName]=useState('');
  const [productImage,setProductImage]=useState<File|null>(null);
  const [musicStyle,setMusicStyle]=useState('Afrobeat');
  const [musicMood,setMusicMood]=useState('Énergique');
  const [musicLanguage,setMusicLanguage]=useState('Français');
  const [cinemaGenre,setCinemaGenre]=useState('drame');
  const [influencerTier,setInfluencerTier]=useState('normal');
  const [quote,setQuote]=useState<{price_minor:number;credits:number}|null>(null);
  const [quoteBusy,setQuoteBusy]=useState(false);
  const [quoteError,setQuoteError]=useState('');
  const [lowCreditDismissed,setLowCreditDismissed]=useState(false);
  const selectedProvider=providerOptions.find(p=>p.id===providerId);
  const selectedInfluencer=influencers.find(x=>x.id===selectedInfluencerId);
  const selectedModel=eligible.find(m=>m.id===modelId);
  useEffect(()=>{if(!providerId&&providerOptions[0])setProviderId(providerOptions[0].id);},[providerId,providerOptions]);
  useEffect(()=>{if(!['video','image','ad'].includes(kind)||!supabase)return;let alive=true;(async()=>{const {data:{user}}=await supabase!.auth.getUser();if(!user)return;const {data}=await supabase!.from('ai_influencers').select('id,name,description,image_path,created_at').eq('user_id',user.id).order('created_at',{ascending:false});const rows=await Promise.all((data||[]).map(async item=>{const {data:link}=await supabase!.storage.from('winner-creations').createSignedUrl(item.image_path,3600);return {...item,signedUrl:link?.signedUrl};}));if(alive)setInfluencers(rows);})();return()=>{alive=false;};},[kind]);
  useEffect(()=>{const first=eligible.find(m=>m.provider_id===providerId);setModelId(first?.id||'');setQuote(null);},[providerId,eligible]);
  
  useEffect(()=>{if(!selectedModel||!supabase){setQuote(null);setQuoteBusy(false);setQuoteError('');return;}let alive=true;setQuoteBusy(true);setQuoteError('');const declaredResolutions=Array.isArray(selectedModel.capabilities?.resolutions)?selectedModel.capabilities.resolutions as string[]:[];const quoteResolution=modality==='video'&&declaredResolutions.length?(declaredResolutions.includes(resolution)?resolution:declaredResolutions[0]):'any';Promise.resolve(supabase.rpc('quote_generation_credits',{p_model_id:selectedModel.id,p_duration_seconds:modality==='audio'?Math.max(1,prompt.length):(modality==='video'||modality==='music')?duration:1,p_resolution:quoteResolution,p_parameters:{generation_type:kind}})).then(({data,error})=>{if(!alive)return;const row=Array.isArray(data)?data[0]:data;setQuoteBusy(false);if(error||!row){setQuote(null);setQuoteError('Tarif non configuré pour ce modèle.');}else setQuote({price_minor:Number(row.price_minor),credits:Number(row.credits)});}).catch((error:unknown)=>{if(!alive)return;console.error('Generation pricing failed:',error);setQuote(null);setQuoteBusy(false);setQuoteError('Impossible de récupérer le tarif. Réessayez.');});return()=>{alive=false;};},[selectedModel,duration,resolution,modality,prompt.length,kind]);
  useEffect(()=>{const max=Number(selectedModel?.capabilities?.max_duration_seconds||300);if(modality==='music'&&duration>max)setDuration(max);},[selectedModel?.id,modality]);
  const availableModels=eligible.filter(m=>m.provider_id===providerId);
  const planVideoLimit=Number(planFeatures.max_video_duration_seconds||30);
  const canSegmentLongVideo=false; // Enabled only after the Render worker is deployed and its secrets are configured.
  const maxDuration=canSegmentLongVideo?Math.min(planVideoLimit,120):Math.min(planVideoLimit,Number(selectedModel?.capabilities?.max_duration_seconds||300));
  const supportedResolutions=Array.isArray(selectedModel?.capabilities?.resolutions)?selectedModel.capabilities.resolutions as string[]:[];
  const resolutionOptions=supportedResolutions.filter(r=>typeof r==='string'&&r.trim().length>0);
  const active=!!selectedModel&&modelAllowed(selectedModel)&&selectedModel.status==='active'&&selectedProvider?.status==='active'&&!!quote;
  const insufficient=!!quote&&credits<quote.credits;
  useEffect(()=>{if(modality==='video'||modality==='image'){if(supportedResolutions.length&&!supportedResolutions.includes(resolution))setResolution(supportedResolutions[0]);if(!supportedResolutions.length&&modality==='image')setResolution('any');}if(modality==='video'&&duration>maxDuration)setDuration(maxDuration);},[maxDuration,modality,selectedModel?.id,supportedResolutions.join(','),resolution,duration]);
  const [generating,setGenerating]=useState(false);
  const [pendingJobId,setPendingJobId]=useState('');
  const [resultAsset,setResultAsset]=useState<any>(null);
  useEffect(()=>{if(!pendingJobId||!supabase)return;let attempts=0;const timer=window.setInterval(async()=>{attempts++;const {data,error}=await supabase!.functions.invoke('generation-status',{body:{job_id:pendingJobId}});if(error)return;if(data?.status==='succeeded'){window.clearInterval(timer);setPendingJobId('');setGenerating(false);const asset=data.assets?.[0];if(asset?.object_path){const {data:link}=await supabase!.storage.from('winner-creations').createSignedUrl(asset.object_path,3600);const {data:download}=await supabase!.storage.from('winner-creations').createSignedUrl(asset.object_path,3600,{download:true});setResultAsset({...asset,signedUrl:link?.signedUrl,downloadUrl:download?.signedUrl});if(kind==='image'&&saveAsInfluencer&&influencerName.trim()){const {data:{user}}=await supabase!.auth.getUser();if(user){const {data:saved,error:saveError}=await supabase!.from('ai_influencers').insert({user_id:user.id,name:influencerName.trim(),description:prompt.trim(),image_path:asset.object_path}).select('id,name,description,image_path,created_at').single();if(saveError)setNotice('Image créée, mais impossible d’enregistrer l’influenceur : '+saveError.message);else if(saved){const {data:profileLink}=await supabase!.storage.from('winner-creations').createSignedUrl(saved.image_path,3600);setInfluencers(current=>[{...saved,signedUrl:profileLink?.signedUrl},...current]);setNotice('Votre influenceur IA « '+influencerName.trim()+' » a été enregistré dans votre espace.');}}}}if(!(kind==='image'&&saveAsInfluencer&&influencerName.trim()))setNotice('Création terminée et enregistrée dans Ma bibliothèque.');}else if(data?.status==='refunded'){window.clearInterval(timer);setPendingJobId('');setGenerating(false);setNotice(data.error_message||'La génération a échoué. Les crédits ont été restitués.');}else if(attempts>=90){window.clearInterval(timer);setPendingJobId('');setGenerating(false);setNotice('La génération prend plus de temps que prévu. Tu peux vérifier son état dans la bibliothèque dans quelques instants.');}},8000);return()=>window.clearInterval(timer);},[pendingJobId]);
  const uploadReference=async(file:File)=>{const {data:{user}}=await supabase!.auth.getUser();if(!user)throw new Error('Reconnectez-vous avant d’envoyer vos fichiers.');const safeName=file.name.replace(/[^a-zA-Z0-9._-]/g,'_');const path=user.id+'/references/'+crypto.randomUUID()+'-'+safeName;const {error}=await supabase!.storage.from('winner-creations').upload(path,file,{upsert:false,contentType:file.type});if(error)throw new Error('Téléversement impossible : '+error.message);const {data,error:signedError}=await supabase!.storage.from('winner-creations').createSignedUrl(path,3600);if(signedError||!data?.signedUrl)throw new Error('Impossible de préparer le lien sécurisé du fichier.');return data.signedUrl;};
  const submit=async(e:FormEvent)=>{e.preventDefault();if(!prompt.trim()){setNotice('Décrivez votre création.');return;}if(kind==='image'&&saveAsInfluencer&&!influencerName.trim()){setNotice('Donnez un nom à votre influenceur IA.');return;}if(!selectedModel){setNotice('Sélectionnez un fournisseur et un modèle.');return;}if(insufficient){setLowCreditDismissed(false);setNotice('Crédits insuffisants : '+(quote?.credits||0)+' nécessaires, '+credits+' disponibles.');return;}if(!active){setNotice('Cette option de génération n’est pas encore disponible.');return;}if(kind==='video'&&selectedModel.capabilities?.requires_video_reference&&!file&&!videoReferenceUrl){setNotice('Ajoutez la vidéo de référence depuis votre médiathèque.');return;}if(kind==='video'&&selectedModel.capabilities?.requires_character_image&&!characterImage&&!characterImageUrl&&!selectedInfluencer){setNotice('Ajoutez la photo du personnage à utiliser.');return;}if(kind==='ad'&&!productImage&&!productImageUrl){setNotice('Ajoutez la photo de votre produit pour créer la publicité.');return;}setGenerating(true);try{const parameters:Record<string,any>={};if(kind==='image'&&selectedModel.code==='higgsfield_ai_influencer'){parameters.tier=influencerTier;parameters.selection={gender:['female']};if(selectedInfluencer?.signedUrl)parameters.image_url=selectedInfluencer.signedUrl;else if(characterImageUrl)parameters.image_url=characterImageUrl;else if(characterImage)parameters.image_url=await uploadReference(characterImage);}else if(kind==='image'&&(selectedModel.capabilities?.image_input||selectedModel.capabilities?.supports_image_reference)&&selectedInfluencer?.signedUrl){parameters.image_urls=[selectedInfluencer.signedUrl];}if(kind==='video'&&selectedModel.capabilities?.requires_video_reference){if(videoReferenceUrl)parameters.video_url=videoReferenceUrl;else if(file&&file.type.startsWith('video/'))parameters.video_url=await uploadReference(file);else throw new Error('Ajoutez une vidéo de référence valide.');if(selectedInfluencer?.signedUrl){parameters.image_urls=[selectedInfluencer.signedUrl];}else if(characterImageUrl){parameters.image_urls=[characterImageUrl];}else if(characterImage){if(!characterImage.type.startsWith('image/'))throw new Error('La référence du personnage doit être une image.');parameters.image_urls=[await uploadReference(characterImage)];}}else if(kind==='video'&&selectedModel.capabilities?.supports_video_reference&&(file||videoReferenceUrl)){if(videoReferenceUrl)parameters.video_urls=[videoReferenceUrl];else if(file&&file.type.startsWith('video/'))parameters.video_urls=[await uploadReference(file)];else throw new Error('La référence doit être une vidéo.');}if(kind==='video'&&selectedModel.capabilities?.supports_image_reference&&!selectedModel.capabilities?.requires_video_reference){if(selectedInfluencer?.signedUrl)parameters.image_urls=[selectedInfluencer.signedUrl];else if(characterImageUrl)parameters.image_urls=[characterImageUrl];else if(characterImage){parameters.image_urls=[await uploadReference(characterImage)];}}if(kind==='ad'){let adImages:string[]=[];if(productImageUrl)adImages.push(productImageUrl);else if(productImage){if(!productImage.type.startsWith('image/'))throw new Error('Le produit doit être une image.');adImages.push(await uploadReference(productImage));}else throw new Error('Choisissez la photo de votre produit.');if(selectedInfluencer?.signedUrl)adImages.push(selectedInfluencer.signedUrl);parameters.image_urls=adImages.slice(0,16);if(file){if(!file.type.startsWith('video/'))throw new Error('La référence publicitaire doit être une vidéo.');const uploadedVideo=await uploadReference(file);parameters.video_urls=[uploadedVideo];parameters.video_url=uploadedVideo;}}const enrichedPrompt=modality==='music'?prompt+'\nStyle musical : '+musicStyle+'. Ambiance : '+musicMood+'. Langue : '+musicLanguage+'.':kind==='video'&&selectedModel.code==='higgsfield_cinema_studio_4'?prompt+'\nGenre cinématographique : '+cinemaGenre+'. Direction artistique : film dramatique, scènes cohérentes, jeu naturel, éclairage cinématographique et continuité visuelle.':prompt;if(kind==='video'&&selectedModel.code==='higgsfield_cinema_studio_4')parameters.generate_audio=true;if(modality==='image'&&resolutionOptions.length>0)parameters.resolution=resolutionOptions.includes(resolution)?resolution:resolutionOptions[0];const {data,error}=await supabase!.functions.invoke('generation-start',{body:{model_id:selectedModel.id,prompt:enrichedPrompt,duration_seconds:modality==='image'?1:modality==='audio'?Math.max(1,prompt.length):duration,resolution:((modality==='video'||modality==='image')&&resolutionOptions.length>0)?(resolutionOptions.includes(resolution)?resolution:resolutionOptions[0]):'any',aspect_ratio:ratio,idempotency_key:crypto.randomUUID(),parameters,generation_type:kind}});if(error||data?.error||!data?.job_id)throw new Error(data?.message||data?.error||error?.message||'Impossible de lancer la génération.');setPendingJobId(data.job_id);setNotice('Génération envoyée au fournisseur. Le résultat sera enregistré automatiquement dans Ma bibliothèque.');}catch(err){setGenerating(false);setNotice(err instanceof Error?err.message:'Une erreur est survenue pendant le téléversement.');}};
  return <><div className="studio-workspace"><form className="studio-form" onSubmit={submit}><div className="form-top"><div><span className="eyebrow">CRÉATION IA</span><h2>{title}</h2><p>Choisissez le fournisseur, puis un modèle disponible chez ce fournisseur.</p></div><span className="studio-balance"><Sparkles size={14}/>{money(credits)} crédits</span></div>
<div className="provider-select"><label>1. Sélectionnez votre IA<select value={providerId} onChange={e=>setProviderId(e.target.value)}><option value="">Choisir un fournisseur</option>{providerOptions.map(p=><option key={p.id} value={p.id}>{p.name} · {p.status==='active'?'Disponible':p.status==='disabled'?'Indisponible':'En test'}</option>)}</select></label><div className="provider-logo">{selectedProvider?.logo_url?<img src={selectedProvider.logo_url} alt={selectedProvider.name}/>: (selectedProvider?.name||'IA').slice(0,2).toUpperCase()}</div></div><label>2. Sélectionnez le modèle<select value={modelId} onChange={e=>setModelId(e.target.value)} disabled={!providerId}><option value="">Choisir un modèle</option>{availableModels.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select></label>

    <label>{selectedModel?.modality==='audio'?'3. Texte à faire lire':'3. Décrivez votre création'}<textarea value={prompt} onChange={e=>setPrompt(e.target.value)} placeholder={selectedModel?.modality==='audio'?'Écrivez le texte en français que la voix doit lire…':kind==='image'&&selectedModel?.code==='higgsfield_ai_influencer'?'Décrivez votre influenceuse IA : apparence adulte, origine, visage, coiffure, personnalité, vêtements et univers visuel…':kind==='image'?'Décrivez précisément votre image : sujet, style, lumière, décor et composition…':'Décrivez votre produit, le style, les mouvements de caméra, l’ambiance et le résultat souhaité…'} maxLength={selectedModel?.capabilities?.max_chars?Number(selectedModel.capabilities.max_chars):undefined}/></label>
    {kind==='image'&&selectedModel?.code==='higgsfield_ai_influencer'&&<div className="alixya-options"><label>Style de personnage<select value={influencerTier} onChange={e=>setInfluencerTier(e.target.value)}><option value="normal">Naturel et réaliste</option><option value="freak">Audacieux et original</option><option value="total">Transformation artistique</option></select></label><div className="upload-zone alixya-reference"><ImageIcon size={22}/><b>{characterImage?.name||(characterImageUrl?'Photo de référence sélectionnée':'Photo de référence (facultative)')}</b><span>Ajoutez une photo pour guider l’apparence de votre influenceuse.</span><label className="btn-outline alixya-file-button">Téléverser une photo<input type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>{setCharacterImage(e.target.files?.[0]||null);setCharacterImageUrl('');}}/></label><button type="button" className="btn-outline" onClick={()=>setPickerTarget('character')}>Choisir dans Ma bibliothèque</button></div></div>}{influencers.length>0&&((kind==='video'&&Boolean(selectedModel?.capabilities?.supports_image_reference||selectedModel?.capabilities?.requires_character_image))||(kind==='image'&&Boolean(selectedModel?.capabilities?.image_input||selectedModel?.capabilities?.supports_image_reference))||(kind==='ad'&&Boolean(selectedModel?.capabilities?.supports_image_reference)))&&<div className="influencer-selector"><label>Choisir une influenceuse IA à réutiliser<select value={selectedInfluencerId} onChange={e=>{setSelectedInfluencerId(e.target.value);setCharacterImage(null);setCharacterImageUrl('');}}><option value="">Sélectionner un influenceur</option>{influencers.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>{selectedInfluencer?.signedUrl&&<img src={selectedInfluencer.signedUrl} alt={selectedInfluencer.name}/>}</div>}{kind==='video'&&<div className="reference-grid">
      <div className="upload-zone"><Film size={22}/><b>{videoReferenceUrl?'Vidéo de référence sélectionnée':'Vidéo de référence'}</b><span>{selectedModel?.capabilities?.requires_video_reference?'Obligatoire pour ce modèle':selectedModel?.capabilities?.supports_video_reference?'Facultatif : le modèle accepte une vidéo de référence':'Ce modèle ne prend pas en charge la vidéo de référence'}</span>{Boolean(selectedModel?.capabilities?.requires_video_reference||selectedModel?.capabilities?.supports_video_reference)&&<button type="button" className="btn-outline" onClick={()=>setPickerTarget('video')}>Sélectionner ou téléverser une vidéo</button>}</div>
      <div className="upload-zone"><UserRound size={22}/><b>{selectedInfluencer?.name||characterImage?.name||(characterImageUrl?'Image sélectionnée':'Image de référence / influenceur IA')}</b><span>{selectedModel?.capabilities?.requires_character_image?'Obligatoire : choisissez un personnage':selectedModel?.capabilities?.supports_image_reference||selectedModel?.capabilities?.supports_character_reference?'Facultatif : le modèle accepte une image de référence':'Ce modèle ne prend pas en charge la photo de référence'}</span>{Boolean(selectedModel?.capabilities?.requires_character_image||selectedModel?.capabilities?.supports_image_reference||selectedModel?.capabilities?.supports_character_reference)&&<button type="button" className="btn-outline" onClick={()=>setPickerTarget('character')}>Sélectionner une image ou un influenceur</button>}</div>
    </div>}{kind==='ad'&&<div className="reference-grid"><div className="upload-zone"><ImageIcon size={22}/><b>{productImage?.name||(productImageUrl?'Image sélectionnée':'Photo du produit')}</b><span>Image du produit à mettre en avant (obligatoire)</span><button type="button" className="btn-outline" onClick={()=>setPickerTarget('product')}>Ouvrir la médiathèque</button></div>{Boolean(selectedModel?.capabilities?.supports_video_reference)&&<label className="upload-zone"><input type="file" accept="video/*" onChange={e=>setFile(e.target.files?.[0]||null)}/><Film size={22}/><b>{file?.name||'Vidéo de référence (facultatif)'}</b><span>Ajoutez une vidéo dont l’IA peut reprendre le mouvement</span></label>}</div>}
    
    {modality==='music'&&<div className="music-options"><label>Style / rythme<select value={musicStyle} onChange={e=>setMusicStyle(e.target.value)}>{['Afrobeat','Amapiano','Coupé-décalé','Afropop','Gospel','R&B','Hip-hop','Dancehall','Highlife','Zouk','Reggae','Instrumental'].map(x=><option key={x}>{x}</option>)}</select></label><label>Ambiance<select value={musicMood} onChange={e=>setMusicMood(e.target.value)}>{['Énergique','Festive','Romantique','Inspirante','Triste','Spirituelle','Dansante','Calme','Épique'].map(x=><option key={x}>{x}</option>)}</select></label><label>Langue<select value={musicLanguage} onChange={e=>setMusicLanguage(e.target.value)}>{['Français','Ewe','Mina','Kabyè','Tem','Bassar','Moba','Ifè','Hausa','Anglais','Sans paroles'].map(x=><option key={x}>{x}</option>)}</select></label></div>}
    {kind==='video'&&selectedModel?.code==='higgsfield_cinema_studio_4'&&<label>Genre du film<select value={cinemaGenre} onChange={e=>setCinemaGenre(e.target.value)}>{['drame','suspense','thriller','romance','action','horreur','historique','épique'].map(x=><option key={x} value={x}>{x[0].toUpperCase()+x.slice(1)}</option>)}</select></label>}
    {modality==='image'&&resolutionOptions.length>0&&<div className="resolution-field"><label>Qualité de l'image<select value={resolutionOptions.includes(resolution)?resolution:resolutionOptions[0]} onChange={e=>setResolution(e.target.value)}>{resolutionOptions.map(r=><option key={r} value={r}>{r==='480p'?'480p · Standard':r==='720p'?'720p · HD':r==='1080p'?'1080p · Full HD':r==='4k'?'4K':r}</option>)}</select></label></div>}
    {modality==='music'&&<label>Durée de la musique<select value={duration} onChange={e=>setDuration(Number(e.target.value))}>{[30,60,90,120,180,240,300].filter(d=>d<=Number(selectedModel?.capabilities?.max_duration_seconds||300)).map(d=><option key={d} value={d}>{d<60?d+' secondes':(d/60)+' minute(s)'}</option>)}</select></label>}
    {modality==='video'&&<><div className="field-row"><label>4. Durée<select value={duration} onChange={e=>setDuration(Number(e.target.value))}>{durationOptions.filter(d=>d<=maxDuration).map(d=><option key={d} value={d}>{d<60?d+' secondes':(d/60)+' minute(s)'}</option>)}</select></label><label>Format<select value={ratio} onChange={e=>setRatio(e.target.value)}><option value="9:16">Vertical — 9:16</option><option value="16:9">Paysage — 16:9</option><option value="1:1">Carré — 1:1</option></select></label></div>{resolutionOptions.length>0&&<div className="resolution-field"><label>5. Résolution<select value={resolutionOptions.includes(resolution)?resolution:resolutionOptions[0]} onChange={e=>setResolution(e.target.value)}>{resolutionOptions.map(r=><option key={r} value={r}>{r==='480p'?'480p · Standard':r==='720p'?'720p · HD':r==='1080p'?'1080p · Full HD':r==='4k'?'4K':r}</option>)}</select></label></div>}</>}
    <div className="estimate-row"><span>Coût estimé</span><b>{quoteBusy?'Calcul…':quote?money(quote.credits)+' crédits':quoteError?'Tarif bientôt disponible':'Sélectionnez un modèle tarifé'}</b></div>
    {insufficient&&!lowCreditDismissed&&<div className="low-credit-panel" role="alert"><b>Crédits insuffisants</b><p>Cette création nécessite {money(quote!.credits)} crédits. Votre portefeuille contient {money(credits)} crédits. Il vous manque {money(quote!.credits-credits)} crédits.</p><div><button type="button" className="btn-primary" onClick={onRecharge}>Recharger mon portefeuille</button><button type="button" className="btn-outline" onClick={()=>setLowCreditDismissed(true)}>Retourner à la création</button></div></div>}
    <button className="btn-primary generate-btn" type="submit" disabled={generating||!selectedModel||!quote||quoteBusy||insufficient}><Sparkles size={17}/> {generating?'Génération en cours…':'Créer maintenant'}</button>
  </form><aside className="studio-aside"><div className="aside-preview">{resultAsset?.signedUrl?(resultAsset.asset_type==='image'?<img className="studio-result-image" src={resultAsset.signedUrl} alt="Votre création"/>:resultAsset.asset_type==='video'?<video className="studio-result-video" src={resultAsset.signedUrl} controls/>:<audio src={resultAsset.signedUrl} controls/>):<div className="preview-empty"><Sparkles size={38}/><b>Votre création apparaîtra ici</b><span>Les résultats terminés seront ajoutés à votre bibliothèque.</span></div>}{resultAsset?.signedUrl&&<a className="btn-primary studio-download" href={resultAsset.downloadUrl||resultAsset.signedUrl} download><Download size={15}/> Télécharger</a>}</div>{kind==='image'&&<section className="influencer-dock"><div className="influencer-dock-heading"><div className="influencer-dock-icon"><UserRound size={18}/></div><div><b>Mes influenceurs IA</b><span>{influencers.length} personnage(s) enregistré(s)</span></div></div>{influencers.length===0?<p className="influencer-dock-empty">Les personnages que vous enregistrez apparaîtront ici.</p>:<div className="influencer-dock-list">{influencers.map(person=><div className="influencer-dock-person" key={person.id}>{person.signedUrl?<img src={person.signedUrl} alt={person.name}/>:<UserRound size={18}/>}<span>{person.name}</span></div>)}</div>}</section>}</aside></div>{pickerTarget&&<MediaPicker onClose={()=>setPickerTarget(null)} onSelect={(url,_name,influencerId)=>{if(pickerTarget==='character'){setCharacterImageUrl(url);setCharacterImage(null);setSelectedInfluencerId(influencerId||'');}else if(pickerTarget==='video'){setVideoReferenceUrl(url);setFile(null);}else{setProductImageUrl(url);setProductImage(null);}setPickerTarget(null);}} mediaType={pickerTarget==='video'?'video':'image'}/>}</>;
}
export default App;
