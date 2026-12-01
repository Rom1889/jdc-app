/* =========================================================================
   revenuecat-bridge.js — Pont entre RevenueCat (StoreKit) et packManager.js
   Chargé APRÈS packManager.js et APRÈS le SDK Capacitor.
   Ne fait rien dans un navigateur classique (web) : le système de test
   local de packManager.js (markPurchased/localStorage) continue de
   fonctionner tel quel pour le développement/preview web.
   ========================================================================= */
(function(){
  // Clé API RevenueCat (publique, sûre à exposer côté client) — à remplacer
  // par ta vraie clé "Apple App Store" depuis le dashboard RevenueCat.
  const REVENUECAT_API_KEY = "appl_IDatHLGMaBvrWmOogrdTRFiPdPL";

  const isNative = () => !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());

  async function getPurchasesPlugin(){
    // Le plugin s'enregistre sous window.Capacitor.Plugins.Purchases une fois le SDK chargé
    if(window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Purchases){
      return window.Capacitor.Plugins.Purchases;
    }
    return null;
  }

  // Synchronise l'état RevenueCat -> PackManager (marque comme achetés tous les
  // packs dont le productID RevenueCat a été acheté, actif ou non — cohérent
  // avec des achats non-consommables qui ne "expirent" jamais).
  async function syncFromCustomerInfo(customerInfo){
    if(!window.PackManager || !customerInfo) return;
    const owned = new Set(customerInfo.allPurchasedProductIdentifiers || []);
    Object.keys(window.PackManager.CATALOG).forEach(packId=>{
      const pid = window.PackManager.productId(packId);
      if(owned.has(pid)) window.PackManager.markPurchased(packId);
    });
  }

  let configured = null; // promesse résolue quand RevenueCat est configuré

  async function init(){
    if(!isNative()) return; // rien à faire en navigateur web (mode test local)
    if(configured) return configured;
    configured = (async ()=>{
      const Purchases = await getPurchasesPlugin();
      if(!Purchases){ console.warn("[RCBridge] Plugin Purchases introuvable — vérifie l'installation native."); return false; }
      try{
        await Purchases.configure({ apiKey: REVENUECAT_API_KEY });
      }catch(e){
        console.error("[RCBridge] échec configure:", e);
        return false;
      }
      try{
        const { customerInfo } = await Purchases.getCustomerInfo();
        await syncFromCustomerInfo(customerInfo);
      }catch(e){
        console.error("[RCBridge] échec getCustomerInfo:", e);
      }
      return true;
    })();
    return configured;
  }

  // Message d'erreur lisible à partir d'une erreur RevenueCat/StoreKit
  function describeError(e){
    if(!e) return "erreur inconnue";
    const parts = [];
    if(e.code !== undefined) parts.push("code " + e.code);
    if(e.message) parts.push(e.message);
    const d = e.data || {};
    if(d.readableErrorCode) parts.push(d.readableErrorCode);
    if(d.underlyingErrorMessage) parts.push(d.underlyingErrorMessage);
    return parts.join(" — ") || JSON.stringify(e);
  }

  // Lance un vrai achat StoreKit pour le pack demandé.
  async function purchase(packId){
    await init();
    const Purchases = await getPurchasesPlugin();
    if(!Purchases) throw new Error("Plugin Purchases indisponible");
    const pid = window.PackManager.productId(packId);
    let product = null;
    try{
      const { products } = await Purchases.getProducts({ productIdentifiers: [pid], type: "NON_SUBSCRIPTION" });
      if(products && products.length) product = products[0];
    }catch(e){
      console.warn("[RCBridge] getProducts a échoué:", e);
    }
    // Si StoreKit n'a rien renvoyé, on tente quand même l'achat par identifiant :
    // StoreKit renvoie alors une erreur détaillée au lieu d'une liste vide.
    let customerInfo;
    try{
      ({ customerInfo } = await Purchases.purchaseStoreProduct({ product: product || { identifier: pid } }));
    }catch(e){
      if(e && (e.userCancelled || (e.data && e.data.userCancelled) || e.code === "1" || e.code === 1)){
        throw new Error("Achat annulé");
      }
      throw new Error((product ? "" : "Produit non renvoyé par StoreKit (" + pid + ") — ") + describeError(e));
    }
    await syncFromCustomerInfo(customerInfo);
    return true;
  }

  // Restaure les achats déjà faits par ce compte Apple (obligatoire côté App Store).
  async function restore(){
    await init();
    const Purchases = await getPurchasesPlugin();
    if(!Purchases) throw new Error("Plugin Purchases indisponible");
    const { customerInfo } = await Purchases.restorePurchases();
    await syncFromCustomerInfo(customerInfo);
    return true;
  }

  window.RCBridge = { isNative, purchase, restore, init };
  if(document.readyState === "loading"){
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
