// jscodeshift ships its parsers as plain CommonJS files with no types.
declare module "jscodeshift/parser/ts.js" {
  const makeParser: () => { parse(code: string): unknown };
  export default makeParser;
}
declare module "jscodeshift/parser/tsx.js" {
  const makeParser: () => { parse(code: string): unknown };
  export default makeParser;
}
