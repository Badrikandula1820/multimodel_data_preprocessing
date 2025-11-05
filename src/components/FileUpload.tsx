import { useState, useRef } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useToast } from "@/hooks/use-toast";
import { Upload, Loader2, FileText, Image, Music, Film } from "lucide-react";

interface FileUploadProps {
  userId: string;
  onUploadComplete: () => void;
}

// ✅ Extract text from PDF using pdf.js
async function extractPdfText(file: File): Promise<string> {
  const { getDocument, GlobalWorkerOptions } = await import("pdfjs-dist");
  GlobalWorkerOptions.workerSrc =
    "https://unpkg.com/pdfjs-dist@3.11.174/build/pdf.worker.min.js";

  const arrayBuffer = await file.arrayBuffer();
  const pdf = await getDocument({ data: arrayBuffer }).promise;
  let text = "";

  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    const strings = content.items.map((it: any) => it.str || "").join(" ");
    text += strings + "\n\n";
  }

  console.log("✅ PDF extraction finished. Text length:", text.length);
  return text;
}

const FileUpload = ({ userId, onUploadComplete }: FileUploadProps) => {
  const [uploading, setUploading] = useState(false);
  const [processing, setProcessing] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { toast } = useToast();

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    setUploading(true);
    try {
      for (const file of Array.from(files)) {
        console.log("Uploading file:", file.name);

        // Step 1: Upload file to Supabase storage
        const filePath = `${userId}/${Date.now()}-${file.name}`;
        const { error: uploadError } = await supabase.storage
          .from("documents")
          .upload(filePath, file);
        if (uploadError) throw uploadError;

        // Step 2: Create DB entry
        const { data: document, error: docError } = await supabase
          .from("documents")
          .insert({
            user_id: userId,
            filename: file.name,
            file_type: file.type,
            file_size: file.size,
            storage_path: filePath,
          })
          .select()
          .single();
        if (docError) throw docError;

        // Step 3: Extract PDF text (client-side)
        setProcessing(true);
        let rawText: string = "";
        if (file.type === "application/pdf") {
          try {
            const extracted = await extractPdfText(file);
            rawText = (extracted || "").slice(0, 200_000);
          } catch (err) {
            console.error("⚠️ PDF extraction failed:", err);
            rawText = "";
          }
          console.log("📄 rawText length:", rawText.length);
          if (!rawText || rawText.trim().length === 0) {
            rawText = "<<CLIENT_NO_TEXT>>"; // signal to backend
          }
        }

        // Step 4: Call Supabase function
        const { error: processError, data } = await supabase.functions.invoke(
          "process-document",
          { body: { documentId: document.id, rawText } }
        );

        console.log("🧩 Function response:", data, processError);

        if (processError) {
          console.error("Processing error:", processError);
          toast({
            title: "Processing Error",
            description: `${file.name} uploaded but text extraction failed`,
            variant: "destructive",
          });
        } else {
          toast({
            title: "Success!",
            description: `${file.name} uploaded and processed successfully.`,
          });
        }
      }

      onUploadComplete();
    } catch (error: any) {
      console.error("❌ Upload error:", error);
      toast({
        title: "Upload failed",
        description: error.message,
        variant: "destructive",
      });
    } finally {
      setUploading(false);
      setProcessing(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  return (
    <Card className="p-6 border-2 border-dashed border-border hover:border-primary transition-all">
      <div className="space-y-4">
        <div className="flex items-center justify-center">
          {uploading || processing ? (
            <Loader2 className="h-12 w-12 animate-spin text-primary" />
          ) : (
            <Upload className="h-12 w-12 text-muted-foreground" />
          )}
        </div>

        <div className="text-center space-y-2">
          <h3 className="font-semibold text-lg">Upload Documents</h3>
          <p className="text-sm text-muted-foreground">
            {uploading
              ? "Uploading files..."
              : processing
              ? "Processing document..."
              : "Support: PDF, DOCX, PPTX, TXT, MD, Images, Audio, Video"}
          </p>
          </div>

        <input
          ref={fileInputRef}
          type="file"
          onChange={handleFileUpload}
          multiple
          accept=".pdf,.docx,.pptx,.txt,.md,.png,.jpg,.jpeg,.mp3,.mp4"
          className="hidden"
          id="file-upload"
        />

        <Button
          onClick={() => fileInputRef.current?.click()}
          disabled={uploading || processing}
          className="w-full bg-primary hover:bg-primary-hover transition-all"
        >
          {uploading || processing ? (
            <>
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              {uploading ? "Uploading..." : "Processing..."}
            </>
          ) : (
            <>
              <Upload className="mr-2 h-4 w-4" />
              Choose Files
            </>
          )}
        </Button>
      </div>
    </Card>
  );
};

export default FileUpload;
