const path = require('path');
const {merge} = require('webpack-merge');
const common = require('./webpack.common.js');
const HtmlWebpackPlugin = require('html-webpack-plugin'); // 生成html文件
const MiniCssExtractPlugin = require('mini-css-extract-plugin');// 提取css
const CssMinimizerPlugin = require('css-minimizer-webpack-plugin');// 压缩css
const TerserPlugin = require('terser-webpack-plugin'); //压缩js
module.exports = merge(common, {
    mode:'production',
    output: {
        filename: '[name].js',
        path: path.resolve(__dirname, '../build'),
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
                test: /\.s[ca]ss$/,
                use: [
                    'style-loader', // 将 JS 字符串生成为 style 节点
                    'css-loader',
                    'postcss-loader',
                    'sass-loader'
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
            minify: {
                removeComments: true,
            },
            chunks: ['main'],
        }),
        new HtmlWebpackPlugin({
            template: './public/index.html',
            title: 'popup',
            inject: 'body',
            filename: 'popup.html',
            minify: {
                removeComments: true,
            },
            chunks: ['popup'],
        }),
        new HtmlWebpackPlugin({
            template: './public/index.html',
            title: 'options',
            inject: 'body',
            filename: 'options.html',
            minify: {
                removeComments: true,
            },
            chunks: ['options'],
        }),
        new MiniCssExtractPlugin({
            filename: 'style/[name]-bundle-[contenthash:6].css',
        })
    ],
    optimization: {
        // splitChunks: {
        // // 公共模块提取
        //     cacheGroups: {
        //         defalut: {
        //             name: 'common',
        //             chunks: 'all',
        //             minChunks: 2,
        //         }
        //     }
        // },
        minimize:true,
        minimizer: [
            new CssMinimizerPlugin(),
            new TerserPlugin({
                terserOptions:{
                    compress: {
                        drop_console: true, // 屏蔽log
                    }
                }
            })
        ],
    },
});