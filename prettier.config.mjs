export default {
  printWidth: 100,
  tabWidth: 2,
  singleQuote: true,
  trailingComma: "es5",
  bracketSpacing: true,
  arrowParens: "avoid",
  endOfLine: "lf",
  plugins: [],
  overrides: [
    {
      files: "*.json",
      options: { printWidth: 200 }
    },
    {
      files: "*.md",
      options: { printWidth: 120, proseWrap: "always" }
    }
  ]
};