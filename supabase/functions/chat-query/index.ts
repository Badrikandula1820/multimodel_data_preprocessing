import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const { query, sessionId, userId } = await req.json();
    
    const authHeader = req.headers.get('Authorization')!;
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_ANON_KEY') ?? '',
      { global: { headers: { Authorization: authHeader } } }
    );

    console.log('Processing query:', query);

    // Get user's document chunks for context
    const { data: userDocs } = await supabase
      .from('documents')
      .select('id')
      .eq('user_id', userId);

    const docIds = userDocs?.map(d => d.id) || [];

    // Search relevant chunks (simplified - in production use vector similarity)
    let relevantChunks: any[] = [];
    if (docIds.length > 0) {
      const { data: chunks } = await supabase
        .from('document_chunks')
        .select('chunk_text, metadata')
        .in('document_id', docIds)
        .limit(10);
      
      relevantChunks = chunks || [];
    }

    if (!relevantChunks || relevantChunks.length === 0 || 
    relevantChunks.every(c => !c.chunk_text || c.chunk_text.trim().length < 20)) {
  return new Response(
    JSON.stringify({
      error: 'No extractable text available for this document. Please re-upload with text layer or enable OCR.'
    }),
    { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
  );
}

    // Build context from chunks
    const context = relevantChunks
      .map((chunk, idx) => `[Document ${idx + 1}: ${chunk.metadata?.filename}]\n${chunk.chunk_text}`)
      .join('\n\n');

    // Get chat history
    const { data: messages } = await supabase
      .from('chat_messages')
      .select('role, content')
      .eq('session_id', sessionId)
      .order('created_at', { ascending: true })
      .limit(10);

    const chatHistory = messages || [];

    // Call AI with context
    const LOVABLE_API_KEY = Deno.env.get('LOVABLE_API_KEY');
    const systemPrompt = `You are an intelligent assistant that helps users query their uploaded documents. 
Use the following context from their documents to answer questions accurately:

${context || 'No documents uploaded yet.'}

Be helpful, accurate, and cite which document you're referencing when applicable.`;

    const aiMessages = [
      { role: 'system', content: systemPrompt },
      ...chatHistory,
      { role: 'user', content: query }
    ];

    const GEMINI_API_KEY = Deno.env.get('GEMINI_API_KEY');
    const response = await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash-latest:generateContent?key=' + GEMINI_API_KEY, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: aiMessages.map((msg) => ({
          role: msg.role,
          parts: [{ text: msg.content }]
        }))
      })
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`AI API error: ${response.status} - ${errorText}`);
    }

    const aiData = await response.json();
    const assistantMessage = aiData?.candidates?.[0]?.content?.parts?.[0]?.text || 'No response';

    // Save messages to database
    await supabase.from('chat_messages').insert([
      { session_id: sessionId, role: 'user', content: query },
      { session_id: sessionId, role: 'assistant', content: assistantMessage }
    ]);

    return new Response(
      JSON.stringify({ response: assistantMessage }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );

  } catch (error) {
    console.error('Error in chat query:', error);
    return new Response(
      JSON.stringify({ error: error instanceof Error ? error.message : 'Unknown error' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});