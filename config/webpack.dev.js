const path = require('path');
const {merge} = require('webpack-merge');
const common = require('./webpack.common.js');
const HtmlWebpackPlugin = require('html-webpack-plugin');
const reloadServer = require('./ReloadServer');
const CompilerGetterPlugin = require('./plugins/CompilerGetterPlugin');
const MiniCssExtractPlugin = require('mini-css-extract-plugin');// 提取css
module.exports = merge(common, {
    mode: 'development',
    entry:{
        background: ['./src/background/index.js', './src/reload/Background'] //background.js
    },
    output: {
        filename: '[name].js',
        path: path.resolve(__dirname, '../dev'),
    },
    devtool: 'cheap-module-source-map',
    devServer: {
        port: 8080,
        client: false,
        hot: false,
        static: {
            directory: path.join(__dirname, '../dev'),
            watch: false,
        },
        compress: true,
        devMiddleware: {
            writeToDisk: true,
        },
        onBeforeSetupMiddleware: function(devServer){
            reloadServer(devServer);
        }
    },
    module: {
        rules: [
            {
                test: /\.css$/,
                use: [
                  'style-loader',
                  'css-loader',
                  'postcss-loader',
                ],
            },
            {
                test: /\.s[ac]ss$/,
                use: [
                    'style-loader', // 将 JS 字符串生成为 style 节点
                    'css-loader', // 将 CSS 转化成 CommonJS 模块
                    'postcss-loader', // 添加前缀
                    'sass-loader', // 将 Sass 编译成 CSS
                ],
            }, 
        ],
    },
    plugins: [
        new HtmlWebpackPlugin({
            template: './public/index.html', // 基于自己的html文件生成html文件
            title: 'main',
            filename: 'main.html', // 生成的html文件名
            inject: 'body', //js文件将插入到body标签中的最底部
            hash: false,
            chunks: ['main'],
        }),
        new HtmlWebpackPlugin({
            template: './public/index.html',
            title: 'popup',
            inject: 'body',
            filename: 'popup.html',
            hash: false,
            chunks: ['popup'],
        }),
        new HtmlWebpackPlugin({
            template: './public/index.html',
            title: 'options',
            inject: 'body',
            filename: 'options.html',
            hash: false,
            chunks: ['options'],
        }),
        new CompilerGetterPlugin(),
        new MiniCssExtractPlugin({
            filename: 'style/[name]-bundle-[contenthash:6].css',
        })
    ]
})