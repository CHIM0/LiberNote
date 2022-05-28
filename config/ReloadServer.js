const SSEStream = require('ssestream').default;
const CompilerGetterPlugin = require('./plugins/CompilerGetterPlugin');
function ReloadServer(devServer) {
    devServer.app.get('/reload', (req, res, next) => {
        const sseStream = new SSEStream(req);
        const compiler = CompilerGetterPlugin.compiler;
        sseStream.pipe(res);
        let closed = false;
        const reloadPlugin = () => {
            if (!closed) {
                sseStream.write(
                    {
                        event: 'compiled successfully',
                        retry: 10000,
                        data: {
                            action: 'reload extension and refresh active page'
                        }
                    },
                    'utf-8',
                    (err) => {
                        if (err) {
                            console.error(err);
                        }
                    },
                );
                setTimeout(() => {
                    sseStream.unpipe(res);
                }, 100);
            }
        };
        compiler.hooks.done.tap(
            'chrome reload plugin',
            reloadPlugin
        );
        res.on('close', () => {
            closed = true;
            sseStream.unpipe(res);
        });
        next();
    });
}
module.exports = ReloadServer;