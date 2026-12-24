// Lets iOS 26 and later go on with a clipping job the user started while FicShelf is off screen
// (modules/keep-going): the task's name has to be allowed in Info.plist and start with the app's own bundle id, which each
// user picks. No entitlement needed, so a free Apple ID can sign it.
const { withInfoPlist } = require('expo/config-plugins');

module.exports = function withClipBackground(config) {
  return withInfoPlist(config, (cfg) => {
    const id = `${cfg.ios?.bundleIdentifier}.clip.*`;
    const allowed = cfg.modResults.BGTaskSchedulerPermittedIdentifiers;
    cfg.modResults.BGTaskSchedulerPermittedIdentifiers = [...new Set([...(Array.isArray(allowed) ? allowed : []), id])];
    return cfg;
  });
};
