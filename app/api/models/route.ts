import { NextResponse } from 'next/server';

export const runtime = 'edge';

interface Model {
    id: string;
    name: string;
    provider: string;
    contextWindow?: number;
}

interface ProviderModels {
    provider: string;
    models: Model[];
}

export async function GET() {
    const models: Model[] = [];
    const errors: string[] = [];

    // 1. OpenAI
    if (process.env.OPENAI_API_KEY) {
        try {
            const response = await fetch('https://api.openai.com/v1/models', {
                headers: {
                    'Authorization': `Bearer ${process.env.OPENAI_API_KEY}`,
                },
            });

            if (response.ok) {
                const data = await response.json();
                const openAIModels = data.data
                    .filter((m: any) => m.id.includes('gpt')) // Filter for GPT models
                    .map((m: any) => ({
                        id: `openai/${m.id}`, // Prefix with provider for consistency
                        name: m.id,
                        provider: 'OpenAI',
                    }));
                models.push(...openAIModels);
            } else {
                errors.push(`OpenAI: ${response.statusText}`);
            }
        } catch (error: any) {
            errors.push(`OpenAI: ${error.message}`);
        }
    }

    // 2. Google (Gemini)
    if (process.env.GOOGLE_GENERATIVE_AI_API_KEY) {
        try {
            const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${process.env.GOOGLE_GENERATIVE_AI_API_KEY}`);

            if (response.ok) {
                const data = await response.json();
                const googleModels = data.models
                    .filter((m: any) => m.name.includes('gemini'))
                    .map((m: any) => {
                        const id = m.name.replace('models/', '');
                        return {
                            id: `google/${id}`,
                            name: m.displayName || id,
                            provider: 'Google',
                            contextWindow: m.inputTokenLimit,
                        };
                    });
                models.push(...googleModels);
            } else {
                errors.push(`Google: ${response.statusText}`);
            }
        } catch (error: any) {
            errors.push(`Google: ${error.message}`);
        }
    }

    // 3. Groq
    if (process.env.GROQ_API_KEY) {
        try {
            const response = await fetch('https://api.groq.com/openai/v1/models', {
                headers: {
                    'Authorization': `Bearer ${process.env.GROQ_API_KEY}`,
                },
            });

            if (response.ok) {
                const data = await response.json();
                const groqModels = data.data.map((m: any) => ({
                    id: `groq/${m.id}`, // Prefix might be needed if using AI SDK with specific provider prefix
                    name: m.id,
                    provider: 'Groq',
                }));
                models.push(...groqModels);
            } else {
                errors.push(`Groq: ${response.statusText}`);
            }
        } catch (error: any) {
            errors.push(`Groq: ${error.message}`);
        }
    }

    // 4. Anthropic (Static list as they don't have a public list models endpoint that is standard/easy to use without SDK)
    if (process.env.ANTHROPIC_API_KEY) {
        const anthropicModels = [
            { id: 'anthropic/claude-3-5-sonnet-20240620', name: 'Claude 3.5 Sonnet', provider: 'Anthropic' },
            { id: 'anthropic/claude-3-opus-20240229', name: 'Claude 3 Opus', provider: 'Anthropic' },
            { id: 'anthropic/claude-3-sonnet-20240229', name: 'Claude 3 Sonnet', provider: 'Anthropic' },
            { id: 'anthropic/claude-3-haiku-20240307', name: 'Claude 3 Haiku', provider: 'Anthropic' },
        ];
        models.push(...anthropicModels);
    }

    // 5. Ollama (Optional)
    if (process.env.OLLAMA_BASE_URL) {
        try {
            const baseUrl = process.env.OLLAMA_BASE_URL.replace(/\/$/, '');
            const response = await fetch(`${baseUrl}/api/tags`);

            if (response.ok) {
                const data = await response.json();
                const ollamaModels = data.models.map((m: any) => ({
                    id: `ollama/${m.name}`,
                    name: m.name,
                    provider: 'Ollama',
                }));
                models.push(...ollamaModels);
            }
        } catch (error) {
            // Ignore Ollama errors as it might be local and not accessible from edge
            console.warn('Ollama fetch failed', error);
        }
    }

    // Fallback/Default models if nothing found (or to ensure critical ones are there)
    // This ensures the app works even if API calls fail or keys are missing but we want to show options
    if (models.length === 0) {
        // You might want to return a default list or just empty
    }

    return NextResponse.json({
        models,
        count: models.length,
        errors: errors.length > 0 ? errors : undefined
    });
}
