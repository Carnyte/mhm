// Modules load when they're first used, not all at launch (React Native's own default; Expo leaves it off).
// A module that must run at launch for what it registers is named in src/launch.ts.
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
const options = config.transformer.getTransformOptions;
config.transformer.getTransformOptions = async (...args) => {
  const o = await options(...args);
  return { ...o, transform: { ...o.transform, inlineRequires: true } };
};

module.exports = config;
