module.exports = {
	plugins: {
		// tailwindcss: {},
		autoprefixer: {},
		// Minify CSS in production
		...(process.env.NODE_ENV === 'production' && {
			cssnano: {
				preset: [
					'default',
					{
						discardComments: { removeAll: true },
						normalizeWhitespace: true,
						// Preserve CSS custom properties (variables)
						cssDeclarationSorter: false,
					},
				],
			},
		}),
	},
};
