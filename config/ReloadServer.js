const CompilerGetterPlugin = require('./plugins/CompilerGetterPlugin');
function ReloadServer(devServer) {
    devServer.app.get('/reload', (req, res, next) => {
        const compiler = CompilerGetterPlugin.compiler;
        res.writeHead(200, {
            'Cache-Control': 'no-cache',
            'Connection': 'keep-alive',
            'Content-Type': 'text/event-stream',
        });
        let closed = false;
        const reloadPlugin = () => {
            if (!closed) {
                res.write('event: compiled successfully\n');
                res.write('retry: 10000\n');
                res.write(`data: ${JSON.stringify({action: 'reload extension and refresh active page'})}\n\n`);
            }
        };
        compiler.hooks.done.tap(
            'chrome reload plugin',
            reloadPlugin
        );
        res.on('close', () => {
            closed = true;
            res.end();
        });
    });
}
module.exports = ReloadServer;
