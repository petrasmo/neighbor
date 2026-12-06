// functions/traktoriai/tractorsHub.js
const {
  getJohnDeereLoginUrl,
  exchangeDeereCode,
  syncJohnDeereData,
  pushFieldsToJohnDeere,
  uploadVraZipToJohnDeere,
  disconnectJohnDeere,
} = require("./johnDeereSync");

const {
  connectClaasAccount,
  getUserClaasData,
  pushFieldsToClaas,
  uploadVraZipToClaas,
  disconnectClaas,
} = require("./claasSync");

const {
  getAdminGpsUsersList,
  registerJurgisGpsTracker,
  confirmJurgisGpsDelivery,
  deleteJurgisGpsTracker,
  handleJurgisGpsWebhook,
  getJurgisGpsTrackHistory,
} = require("./jurgisGpsSync");

/**
 * Grąžina vieningą visų prijungtų traktorių šeimų (John Deere + CLAAS + JurgisAgro GPS) būseną ir mašinų sąrašą
 */
async function syncAllTractorsCloudData(db, admin, userId) {
  const [deereData, claasData] = await Promise.all([
    syncJohnDeereData(db, admin, userId),
    getUserClaasData(db, userId),
  ]);

  const deereAndGpsMachines = deereData.machines || [];
  const deereOnly = deereAndGpsMachines.filter((m) => !m.isJurgisGps);
  const jurgisOnly = deereAndGpsMachines.filter((m) => m.isJurgisGps);
  const claasOnly = claasData.machines || [];

  return {
    ...deereData,
    claas: {
      isConnected: claasData.isConnected,
      isSandbox: claasData.isSandbox,
      organization: claasData.organization,
      fields: claasData.fields || [],
      machinesCount: claasOnly.length,
    },
    machines: [...deereOnly, ...claasOnly, ...jurgisOnly],
  };
}

module.exports = {
  syncAllTractorsCloudData,
  // 1. John Deere
  getJohnDeereLoginUrl,
  exchangeDeereCode,
  syncJohnDeereData,
  pushFieldsToJohnDeere,
  uploadVraZipToJohnDeere,
  disconnectJohnDeere,
  // 2. CLAAS
  connectClaasAccount,
  getUserClaasData,
  pushFieldsToClaas,
  uploadVraZipToClaas,
  disconnectClaas,
  // 5. JurgisAgro GPS (Teltonika)
  registerJurgisGpsTracker,
  deleteJurgisGpsTracker,
  handleJurgisGpsWebhook,
  getAdminGpsUsersList,
  confirmJurgisGpsDelivery,
  getJurgisGpsTrackHistory,
};