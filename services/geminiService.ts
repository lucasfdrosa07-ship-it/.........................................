import { SYSTEM_INSTRUCTION } from "../constants";

// --- API KEY MANAGEMENT ---
// Chaves de emergência (Fallback).
const FALLBACK_KEYS = [
  "AIzaSyDHsKZv9zk5VN9tlqZ9Ffhl294i-BunRD0",
  "AIzaSyAdmzKq5c0PVqur7WygvyblnfsBY8e1rzE", 
  "AIzaSyDlazOs2TixDhZrvP9pKZ2F23aABhnhDnw"
];

// Lista de modelos para tentar em ordem de preferência/velocidade
// Se um der 404 (não encontrado), o sistema tenta o próximo automaticamente.
const MODELS = [
    "gemini-1.5-flash", 
    "gemini-1.5-flash-latest",
    "gemini-1.5-pro",
    "gemini-pro" // Modelo legado mas muito estável
];

/**
 * Retorna a lista de chaves disponíveis, priorizando a do usuário.
 */
const getAvailableKeys = (): string[] => {
    const keys: string[] = [];
    
    // 1. Tenta pegar a chave do usuário do LocalStorage
    const userKey = localStorage.getItem('USER_GEMINI_KEY');
    if (userKey && userKey.trim().length > 10) {
        keys.push(userKey.trim());
    }
    
    // 2. Adiciona as chaves de fallback
    keys.push(...FALLBACK_KEYS);
    
    return keys;
};

/**
 * Função interna para tentar um modelo específico com uma chave específica.
 */
const tryGenerate = async (key: string, model: string, prompt: string, imagePart?: { mimeType: string; data: string }) => {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`;
    
    const requestBody: any = {
      contents: [{
        parts: [
          { text: prompt }
        ]
      }],
      generationConfig: {
        temperature: 0.7,
        maxOutputTokens: 1000
      }
    };

    if (imagePart) {
      requestBody.contents[0].parts.push({
        inline_data: {
          mime_type: imagePart.mimeType,
          data: imagePart.data
        }
      });
    }

    const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(requestBody),
    });

    if (!response.ok) {
        const errorData = await response.json().catch(() => null);
        
        // Se for 404, lança erro específico para tentar outro modelo
        if (response.status === 404) {
            throw new Error("MODEL_NOT_FOUND");
        }
        
        // Se for erro de chave inválida
        if (response.status === 400 && errorData?.error?.message?.includes('API key')) {
             throw new Error("KEY_INVALID");
        }

        // Outros erros (Quota, Server Error, etc)
        throw new Error(`HTTP ${response.status} - ${errorData?.error?.message || response.statusText}`);
    }

    const data = await response.json();
    
    if (data.promptFeedback?.blockReason) {
        return "⚠️ Mensagem bloqueada pelos filtros de segurança. Seja menos explícito.";
    }

    const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) throw new Error("Resposta vazia da IA.");

    return text;
}

/**
 * Função central (Simples e Robusta).
 * Itera sobre Chaves -> Itera sobre Modelos.
 */
const callGeminiSimple = async (finalPrompt: string, imagePart?: { mimeType: string; data: string }): Promise<string> => {
  const keys = getAvailableKeys();
  let lastError = null;

  // 1. Loop pelas Chaves
  for (const key of keys) {
      // 2. Loop pelos Modelos (Fallback System)
      for (const model of MODELS) {
          try {
              console.log(`[Gemini] Tentando Key ${key.substring(0,5)}... com Modelo ${model}`);
              const result = await tryGenerate(key, model, finalPrompt, imagePart);
              return result; // SUCESSO!
          } catch (error: any) {
              console.warn(`[Gemini] Falha: Key=${key.substring(0,5)}... Model=${model} Erro=${error.message}`);
              
              lastError = error;

              // Se o erro for MODEL_NOT_FOUND, tentamos o próximo modelo com a MESMA chave.
              if (error.message === "MODEL_NOT_FOUND") {
                  continue; 
              }

              // Se a chave for inválida ou quota excedida, paramos de tentar modelos com essa chave
              // e vamos para a próxima chave (break no loop de modelos)
              if (error.message === "KEY_INVALID" || error.message.includes("429")) {
                  break; 
              }
              
              // Para outros erros (500, etc), talvez valha a pena tentar outro modelo?
              // Vamos assumir que erros 500 podem ser do modelo, então continuamos o loop de modelos.
          }
      }
  }

  throw lastError || new Error("Falha total. Verifique sua chave API.");
};

// --- MÉTODOS PÚBLICOS ---

export const sendMessageToGemini = async (
  message: string,
  imagePart?: { mimeType: string; data: string }
): Promise<string> => {
  
  const fullPrompt = `${SYSTEM_INSTRUCTION}\n\n---\n\nDIÁLOGO ATUAL:\nUSUÁRIO: ${message}\nMENTOR:`;

  try {
    return await callGeminiSimple(fullPrompt, imagePart);
  } catch (e: any) {
    console.error("Erro no envio:", e);
    // Mensagem amigável para o usuário final
    if (e.message.includes("KEY_INVALID")) {
        return "ERRO: Sua Chave API não é válida. Verifique se copiou corretamente no Login.";
    }
    if (e.message.includes("429")) {
        return "ERRO: Limite de uso da API excedido. Tente novamente em alguns minutos.";
    }
    return `ERRO DE SISTEMA: ${e.message}. \n\nTente sair e entrar novamente inserindo uma chave válida.`;
  }
};

export const generateMindMapText = async (topic: string): Promise<string | null> => {
  const prompt = `
    ATUE COMO UM ESTRATEGISTA DE ELITE.
    Crie um Mapa Mental hierárquico (formato de texto identado) para resolver esta confusão: "${topic}".
    
    REGRAS:
    1. Use apenas texto puro.
    2. Use hierarquia com marcadores (-, *, +).
    3. Seja brutalmente prático. Nada de teoria. Apenas ações.
    
    Retorne APENAS o mapa.
  `;

  try {
    return await callGeminiSimple(prompt);
  } catch (error) {
    console.error("Erro no MindMap:", error);
    return null;
  }
};