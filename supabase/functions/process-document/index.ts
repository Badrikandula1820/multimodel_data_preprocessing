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
    const { documentId, rawText } = await req.json();
    const hasRaw = typeof rawText === 'string' && rawText.trim().length > 0 && rawText !== '<<CLIENT_NO_TEXT>>';

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    );

    console.log('Processing document:', documentId);

    // Get document metadata
    const { data: document, error: docError } = await supabase
      .from('documents')
      .select('*')
      .eq('id', documentId)
      .maybeSingle();

    if (docError || !document) {
      throw new Error('Document not found');
    }

    let extractedText = '';

    // Helper function to sanitize text for PostgreSQL
    const sanitizeText = (text: string): string => {
      return text
        .replace(/\0/g, '')
        .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
        .replace(/\\u0000/g, '')
        .trim();
    };

    // Helper function to convert ArrayBuffer to base64 (handles large files)
    const arrayBufferToBase64 = (buffer: ArrayBuffer): string => {
      const bytes = new Uint8Array(buffer);
      const chunkSize = 0x8000; // 32KB chunks
      let binary = '';
      for (let i = 0; i < bytes.length; i += chunkSize) {
        const chunk = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
        binary += String.fromCharCode.apply(null, Array.from(chunk));
      }
      return btoa(binary);
    };

    // 1) If client provided raw text (e.g., extracted via PDF.js), use it directly
    if (typeof rawText === 'string' && rawText.trim().length > 0) {
      console.log('Using client-provided extracted text');
      extractedText = sanitizeText(rawText);
    } else {
      // 2) Otherwise, download the file and try to process here
      const { data: fileData, error: downloadError } = await supabase
        .storage
        .from('documents')
        .download(document.storage_path);

      if (downloadError) {
        throw new Error(`Failed to download file: ${downloadError.message}`);
      }

      // Process based on file type
      if (document.file_type.includes('text') || document.file_type.includes('markdown')) {
        const t = await fileData.text();
        extractedText = sanitizeText(t);
      } else if (document.file_type.includes('pdf')) {
        // Try AI extraction only as a fallback (client-side extraction is preferred)
        console.log('PDF without client text; attempting AI extraction...');
        const arrayBuffer = await fileData.arrayBuffer();
        const base64 = arrayBufferToBase64(arrayBuffer);

        // If client sent no usable text, only then consider AI extraction
if (!hasRaw) {
  const LOVABLE_API_KEY = Deno.env.get('LOVABLE_API_KEY');
  if (!LOVABLE_API_KEY) {
    console.error('Missing LOVABLE_API_KEY; cannot perform AI PDF extraction');
    return new Response(
      JSON.stringify({ error: 'No text extracted on client and server-side AI extraction key is missing. Enable OCR or configure LOVABLE_API_KEY.' }),
      { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
  // (your existing AI fetch code continues after this guard)
}


// ✅ Switch from Lovable to Gemini free API
        const GEMINI_API_KEY = Deno.env.get('GEMINI_API_KEY');
        const aiResp = await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash-latest:generateContent?key=' + GEMINI_API_KEY, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [
              {
                role: 'user',
                parts: [
                  { text: 'Extract ALL readable text from this PDF and return only the text content.' },
                  { inline_data: { mime_type: 'application/pdf', data: base64 } }
                ]
              }
            ]
          })
        });

        if (!aiResp.ok) {
  const errText = await aiResp.text();
  console.error('AI PDF extraction failed:', errText);
  return new Response(
    JSON.stringify({ error: 'AI extraction failed; no text extracted. Please re-upload a text-based PDF or enable OCR.' }),
    { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
  );
} else {
          const aiData = await aiResp.json();
          console.log('AI PDF extraction successful, AI Data:', aiData);
          extractedText = sanitizeText(aiData?.candidates?.[0]?.content?.parts?.[0]?.text ?? '');
  if (!extractedText || extractedText.trim().length === 0) {
    return new Response(
      JSON.stringify({ error: 'AI extraction returned empty text.' }),
      { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
}

      } else if (document.file_type.includes('image')) {
        // For images, use AI OCR/description
        const arrayBuffer = await fileData.arrayBuffer();
        const base64 = arrayBufferToBase64(arrayBuffer);
        const LOVABLE_API_KEY = Deno.env.get('LOVABLE_API_KEY');
        const aiResponse = await fetch('https://ai.gateway.lovable.dev/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${LOVABLE_API_KEY}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: 'google/gemini-2.5-flash',
            messages: [
              {
                role: 'user',
                content: [
                  { type: 'text', text: 'Extract all readable text in order and describe key content from this image.' },
                  { type: 'image_url', image_url: { url: `data:${document.file_type};base64,${base64}` } }
                ]
              }
            ]
          })
        });
        const aiData = await aiResponse.json();
        extractedText = sanitizeText(aiData.choices?.[0]?.message?.content ?? '');
      } else if (document.file_type.includes('audio') || document.file_type.includes('video')) {
        // For audio/video, use AI transcription
        const arrayBuffer = await fileData.arrayBuffer();
        const base64 = arrayBufferToBase64(arrayBuffer);
        const LOVABLE_API_KEY = Deno.env.get('LOVABLE_API_KEY');
        const aiResponse = await fetch('https://ai.gateway.lovable.dev/v1/audio/transcriptions', {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${LOVABLE_API_KEY}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: 'openai/whisper-1',
            file: `data:${document.file_type};base64,${base64}`
          })
        });
        const aiData = await aiResponse.json();
        extractedText = sanitizeText(aiData.text ?? '');
      } else {
        extractedText = sanitizeText(`File type ${document.file_type} - ${document.filename}`);
      }
    }

    // Ensure we have some content
    if (!extractedText || extractedText.length === 0) {
      extractedText = `Document: ${document.filename} (${document.file_type})`;
    }

    console.log(`Extracted ${extractedText.length} characters of text`);

    // Split text into chunks (simple chunking - 500 chars per chunk)
    const chunkSize = 500;
    const chunks: any[] = [];

    const safeMetadata = {
      filename: sanitizeText(document.filename),
      file_type: document.file_type || 'unknown'
    };

    for (let i = 0; i < extractedText.length; i += chunkSize) {
      const chunkText = extractedText.slice(i, i + chunkSize);
      chunks.push({
        document_id: documentId,
        chunk_text: chunkText,
        chunk_index: Math.floor(i / chunkSize),
        metadata: safeMetadata
      });
    }

    if (chunks.length > 0) {
      const { error: insertError } = await supabase
        .from('document_chunks')
        .insert(chunks);
      if (insertError) {
        console.error('Insert error details:', insertError);
        throw new Error(`Failed to insert chunks: ${insertError.message}`);
      }
    }

    await supabase
      .from('documents')
      .update({ processed: true })
      .eq('id', documentId);

    console.log(`Processed ${chunks.length} chunks for document ${documentId}`);

    return new Response(
      JSON.stringify({ success: true, chunksCreated: chunks.length, message: 'Document processed successfully' }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  } catch (error) {
    console.error('Error processing document:', error);
    return new Response(
      JSON.stringify({ error: error instanceof Error ? error.message : 'Unknown error' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});