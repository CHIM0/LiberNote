class CompilerGetterPlugin {
    static compiler;
    apply(compiler) {
        CompilerGetterPlugin.compiler = compiler;
    }
}
module.exports = CompilerGetterPlugin;