const CopyPlugin = require('copy-webpack-plugin');
const {CleanWebpackPlugin} = require('clean-webpack-plugin'); // build时清除dist目录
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
                        plugins: [
                            '@babel/plugin-transform-runtime',
                            '@babel/plugin-proposal-class-properties',
                        ]
                    }
                }
            },
            {
                test: /\.(png|jpe?g|gif)$/i,
                loader: 'url-loader',
                options: {
                    name: '[name].[ext]',
                    outputPath: 'images',
                    limit: 8192,
                }
            },
            {
                // 除了 .woff?v=1.1.1 这样的格式以外，还要匹配 woff2.
                test: /\.(woff|woff2)(\?v=\d+\.\d+\.\d+)?$/,
                use: {
                  loader: "url-loader",
                  options: {
                    // 限制为 50k. 超过它就生成独立的文件
                    limit: 50000,
                    // 设置 mimetype
                    // 如果没有这一项，默认会根据文件扩展名来获取
                    mimetype: "application/font-woff",
                    // 输出字体到文件夹
                    name: "./fonts/[name].[ext]",
                  }
                },
            },
        ]
    },
    plugins: [
        new CopyPlugin({
            patterns: [
                {from: "./src/manifest.json", to: "manifest.json"},
                {from: "./src/smooth-corners.js", to: "smooth-corners.js"},
                {from: "./src/rules.json", to: "rules.json"},
                {from: "./src/static/images", to: "images"},
            ]
        }),
        new CleanWebpackPlugin({
            verbose: true,
            cleanStaleWebpackAssets: false,
        }),
    ],
}