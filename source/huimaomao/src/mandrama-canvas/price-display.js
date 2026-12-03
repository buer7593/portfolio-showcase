const currencies=new Set(['CNY','USD','platform-credit']);
export function estimateCurrencyTotals(estimates=[]){
  const totals=new Map();let unverified=false;
  for(const estimate of estimates){const currency=estimate.currency,amount=estimate.total;
    if(!currencies.has(currency)||typeof amount!=='number'||!Number.isFinite(amount)||amount<0){unverified=true;continue;}
    totals.set(currency,(totals.get(currency)||0)+amount);
  }
  return{totals:[...totals].sort(([a],[b])=>a.localeCompare(b)).map(([currency,amount])=>({currency,amount})),unverified};
}
export function formatQuotedMoney(amount,currency,locale='zh-CN',translate=key=>key){
  if(typeof amount!=='number'||!Number.isFinite(amount)||amount<0||!currencies.has(currency))return translate('金额或币种待核实');
  if(currency==='platform-credit')return new Intl.NumberFormat(locale,{maximumFractionDigits:6}).format(amount)+' '+translate('平台额度');
  return new Intl.NumberFormat(locale,{style:'currency',currency,minimumFractionDigits:2,maximumFractionDigits:6}).format(amount);
}
