"use client";

import { useState, useRef, type ChangeEvent } from "react";
import { Camera, User } from "lucide-react";
import { useMutation, useQuery } from "convex/react";
import { toast } from "sonner";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LoadingTile, Page, Tile } from "@/components/shared/page";
import { SigmaMemories } from "@/components/sigma/sigma-memories"; // sigma
import { api } from "../../../../convex/_generated/api";

export default function SettingsPage() {
  const profile = useQuery(api.users.getProfile);
  const updateProfile = useMutation(api.users.updateProfile);
  const generateUploadUrl = useMutation(api.users.generateUploadUrl);

  const [name, setName] = useState("");
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [newPictureFile, setNewPictureFile] = useState<File | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [loadedProfile, setLoadedProfile] = useState<typeof profile>();
  if (profile && profile !== loadedProfile) {
    setLoadedProfile(profile);
    setName(profile.name);
    setPreviewUrl(profile.picture);
  }

  const handleFileSelect = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith("image/")) {
      toast.error("That is not a picture");
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      toast.error("Choose a picture smaller than 5 MB");
      return;
    }

    setNewPictureFile(file);

    const reader = new FileReader();
    reader.onload = (e) => setPreviewUrl(e.target?.result as string);
    reader.readAsDataURL(file);
  };

  const handleRemovePicture = async () => {
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
    setNewPictureFile(null);
    setPreviewUrl(null);
  };

  const handleSave = async () => {
    if (!profile) return;

    if (!name.trim()) {
      toast.error("Enter a name");
      return;
    }

    setIsSaving(true);

    try {
      let storageId = undefined;

      if (newPictureFile) {
        try {
          const uploadUrl = await generateUploadUrl();
          const response = await fetch(uploadUrl, {
            method: "POST",
            headers: { "Content-Type": newPictureFile.type },
            body: newPictureFile,
          });

          if (!response.ok) {
            throw new Error("Failed to upload image");
          }

          const result = await response.json();
          storageId = result.storageId;
        } catch (error) {
          const message = error instanceof Error ? error.message : "Failed to upload image";
          toast.error("Upload failed", { description: message });
          setIsSaving(false);
          return;
        }
      } else if (previewUrl === null && profile.picture) {
        storageId = null as unknown as typeof storageId;
      }

      await updateProfile({
        name: name.trim(),
        picture: storageId,
      });

      toast.success("Saved");

      setNewPictureFile(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to update profile";
      toast.error("Update failed", { description: message });
    } finally {
      setIsSaving(false);
    }
  };

  if (!profile) {
    return (
      <Page title="Settings">
        <LoadingTile label="Loading your settings" />
      </Page>
    );
  }

  const isUnchanged =
    !newPictureFile && name === profile.name && previewUrl === profile.picture;

  return (
    <Page title="Settings">
      <Tile className="sm:p-8">
        <h2 className="text-lg font-semibold">You</h2>
        <form
          className="mt-4 max-w-md space-y-5"
          onSubmit={(event) => {
            event.preventDefault();
            void handleSave();
          }}
        >
          <div className="flex items-center gap-4">
            <Avatar className="size-16">
              <AvatarImage src={previewUrl || undefined} alt="Your picture" />
              <AvatarFallback>
                <User className="size-7 text-muted-foreground" />
              </AvatarFallback>
            </Avatar>
            <Button
              type="button"
              variant="outline"
              onClick={() => fileInputRef.current?.click()}
            >
              <Camera />
              {previewUrl ? "Change picture" : "Add a picture"}
            </Button>
            {previewUrl ? (
              <Button
                type="button"
                variant="ghost"
                disabled={isSaving}
                onClick={handleRemovePicture}
              >
                Remove
              </Button>
            ) : null}
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              aria-label="Your picture"
              onChange={handleFileSelect}
              className="hidden"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="name">Name</Label>
            <Input
              id="name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              disabled={isSaving}
              autoComplete="name"
              className="h-10"
            />
          </div>
          <div>
            <p className="text-sm font-medium">Email</p>
            <p className="mt-1 text-muted-foreground wrap-anywhere">
              {profile.email}
            </p>
            <p className="mt-1 text-[13px] text-muted-foreground">
              This is how you sign in. It cannot be changed here.
            </p>
          </div>
          <Button type="submit" size="lg" disabled={isSaving || isUnchanged}>
            {isSaving ? "Saving…" : "Save"}
          </Button>
        </form>
      </Tile>
      <SigmaMemories /> {/* sigma */}
    </Page>
  );
}
