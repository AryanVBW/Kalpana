# Vercel Deployment Guide

## Prerequisites

1. **Vercel Account**: Sign up at [vercel.com](https://vercel.com)
2. **GitHub Repository**: Push your code to GitHub
3. **Environment Variables**: Set up the required environment variables

## Required Environment Variables

Set these in your Vercel project settings:

### AI API Keys
- `OPENAI_API_KEY` - Your OpenAI API key
- `ANTHROPIC_API_KEY` - Your Anthropic API key  
- `GROQ_API_KEY` - Your Groq API key
- `GOOGLE_API_KEY` - Your Google AI API key

### Optional API Configuration
- `OPENAI_BASE_URL` - Custom OpenAI base URL (optional)
- `ANTHROPIC_BASE_URL` - Custom Anthropic base URL (optional)

### Application Configuration
- `NEXT_PUBLIC_APP_URL` - Your deployed app URL (e.g., `https://your-app.vercel.app`)

## Deployment Steps

1. **Connect Repository**:
   - Go to [vercel.com/dashboard](https://vercel.com/dashboard)
   - Click "New Project"
   - Import your GitHub repository

2. **Configure Environment Variables**:
   - In project settings, go to "Environment Variables"
   - Add all required variables listed above
   - Make sure to set them for Production, Preview, and Development

3. **Deploy**:
   - Vercel will automatically deploy on every push to main
   - The build should complete successfully (as verified locally)

## Build Configuration

The project is configured with:
- **Next.js 15.4.3** with App Router
- **TypeScript** with strict type checking
- **Tailwind CSS** for styling
- **AI SDK** for multiple AI providers
- **Image optimization** with Next.js Image component

## API Routes

All API routes are configured with a 300-second timeout for long-running AI operations:
- `/api/generate-ai-code-stream` - Main AI code generation
- `/api/apply-ai-code-stream` - Apply generated code
- `/api/analyze-edit-intent` - Analyze user intent
- And 15+ other API endpoints

## Performance Optimizations

- ✅ **Image Optimization**: All images use Next.js Image component
- ✅ **Code Splitting**: Automatic code splitting by Next.js
- ✅ **Static Generation**: Pages are statically generated where possible
- ✅ **Bundle Analysis**: Optimized bundle size (429 kB First Load JS)

## Troubleshooting

### Build Issues
- Ensure all environment variables are set
- Check that API keys are valid and have sufficient credits
- Verify Node.js version compatibility (18+)

### Runtime Issues
- Check Vercel function logs for API errors
- Verify environment variables are accessible
- Monitor API rate limits and quotas

## Monitoring

- **Vercel Analytics**: Monitor performance and usage
- **Function Logs**: Check API route execution
- **Error Tracking**: Monitor for runtime errors

## Security Notes

- API keys are stored securely in Vercel environment variables
- No sensitive data is exposed in client-side code
- All API routes are server-side only

## Support

For issues with deployment:
1. Check Vercel function logs
2. Verify environment variables
3. Test locally with `npm run build`
4. Check API provider status and quotas
