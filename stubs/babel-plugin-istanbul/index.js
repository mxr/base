// jest only runs this plugin with coverageProvider "babel". Throw so switching from "v8" fails loudly.
exports.__esModule = true;
exports.default = () => {
  throw new Error('babel-plugin-istanbul is stubbed, use coverageProvider "v8"');
};
