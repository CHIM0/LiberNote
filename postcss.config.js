module.exports = {
    plugins: [
        require('autoprefixer')({
            overrideBrowserslist: [
                'last 2 Chrome versions',
            ],
        }),
    ],
};
