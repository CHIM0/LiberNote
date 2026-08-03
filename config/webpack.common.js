const CopyPlugin = require('copy-webpack-plugin');
module.exports = {
    // 入口文件位置
    entry:{
        content: './src/content/index.js', //注入页面的contentjs
        background: './src/background/index.js', //background.js
        popup: './src/popup/index.js', // popup.js  弹窗页
        options: './src/options/index.js', //插件配置页, 做跳转处理
        main: './src/main/index.js', //插件社区页
    },
    // 输出文件位置
    module: {
        rules: [
            {
                test: /\.(js|jsx)$/,
                exclude: /node_modules/,
                use: {
                    loader: 'babel-loader',
                    options: {
                        presets: ['@babel/preset-env', '@babel/preset-react'],
                    }
                }
            },
            {
                test: /\.(png|jpe?g|gif)$/i,
                type: 'asset',
                parser: {
                    dataUrlCondition: {
                        maxSize: 8192,
                    },
                },
                generator: {
                    filename: 'images/[name][ext]',
                },
            },
            {
                // 除了 .woff?v=1.1.1 这样的格式以外，还要匹配 woff2.
                test: /\.(woff|woff2)(\?v=\d+\.\d+\.\d+)?$/,
                type: 'asset',
                parser: {
                    dataUrlCondition: {
                        maxSize: 50000,
                    },
                },
                generator: {
                    filename: 'fonts/[name][ext]',
                },
            },
        ]
    },
    plugins: [
        new CopyPlugin({
            patterns: [
                {from: "./src/manifest.json", to: "manifest.json"},
                {
                    from: "./src/static/images",
                    to: "images",
                    globOptions: {ignore: ['**/.DS_Store']},
                },
            ]
        }),
    ],
}
