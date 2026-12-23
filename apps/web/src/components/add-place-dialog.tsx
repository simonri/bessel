import type { GooglePlaceSearchResult } from "@bessel/client";
import {
  createPlaceMutation,
  listPlacesQueryKey,
  searchGooglePlacesOptions,
} from "@bessel/client";
import { Button } from "@bessel/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@bessel/ui/components/dialog";
import { Input } from "@bessel/ui/components/input";
import { Label } from "@bessel/ui/components/label";
import { Textarea } from "@bessel/ui/components/textarea";
import { useForm } from "@tanstack/react-form";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { Loader2, MapPin, Plus, Search } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { CategorySelect } from "@/components/category-select";
import { PlaceStatusPicker, RatingPicker } from "@/components/place-fields";
import { TagInput } from "@/components/tag-input";
import { PrimaryButton } from "@/components/ui-kit";
import { client } from "@/lib/client";

export function AddPlaceDialog() {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<"search" | "form">("search");
  const [searchQuery, setSearchQuery] = useState("");
  const [searchEnabled, setSearchEnabled] = useState(false);
  const queryClient = useQueryClient();

  const { data: searchResults, isLoading: isSearching } = useQuery({
    ...searchGooglePlacesOptions({
      client,
      query: { query: searchQuery },
    }),
    enabled: searchEnabled && searchQuery.length >= 2,
  });

  const mutation = useMutation({
    ...createPlaceMutation({ client }),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: listPlacesQueryKey({ client }),
      });
      toast.success("Place added");
      handleClose();
    },
    onError: () => {
      toast.error("Failed to add place");
    },
  });

  const form = useForm({
    defaultValues: {
      name: "",
      address: "",
      country: "",
      latitude: 0,
      longitude: 0,
      googlePlaceId: null as string | null,
      plusCode: null as string | null,
      category: null as string | null,
      tags: [] as string[],
      status: "want_to_go" as "want_to_go" | "visited",
      rating: null as number | null,
      visitedAt: "",
      review: "",
    },
    onSubmit: ({ value }) => {
      mutation.mutate({
        client,
        body: {
          name: value.name,
          address: value.address || null,
          country: value.country || null,
          latitude: value.latitude,
          longitude: value.longitude,
          google_place_id: value.googlePlaceId,
          plus_code: value.plusCode,
          category: value.category,
          tags: value.tags.length > 0 ? value.tags : null,
          status: value.status,
          rating: value.rating,
          visited_at: value.visitedAt ? new Date(value.visitedAt) : null,
          review: value.review || null,
        },
      });
    },
  });

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    if (searchQuery.length >= 2) {
      setSearchEnabled(true);
    }
  };

  const handleSelectPlace = (result: GooglePlaceSearchResult) => {
    form.setFieldValue("name", result.name);
    form.setFieldValue("address", result.address);
    form.setFieldValue(
      "country",
      ((result as Record<string, unknown>).country as string) ?? "",
    );
    form.setFieldValue("latitude", result.latitude);
    form.setFieldValue("longitude", result.longitude);
    form.setFieldValue("googlePlaceId", result.place_id);
    form.setFieldValue("plusCode", result.plus_code ?? null);
    form.setFieldValue("category", result.category ?? null);
    setStep("form");
  };

  const handleManualEntry = () => {
    setStep("form");
  };

  const handleClose = () => {
    setOpen(false);
    setStep("search");
    setSearchQuery("");
    setSearchEnabled(false);
    form.reset();
    mutation.reset();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => (v ? setOpen(true) : handleClose())}
    >
      <DialogTrigger asChild>
        <PrimaryButton size="sm">
          <Plus />
          Add place
        </PrimaryButton>
      </DialogTrigger>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {step === "search" ? "Search for a place" : "Add place"}
          </DialogTitle>
          <DialogDescription>
            {step === "search"
              ? "Search Google Places or add manually."
              : "Review and save the place details."}
          </DialogDescription>
        </DialogHeader>

        {step === "search" ? (
          <div className="space-y-4">
            <form onSubmit={handleSearch} className="flex gap-2">
              <Input
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setSearchEnabled(false);
                }}
                placeholder="Search restaurants, cafes, landmarks..."
                className="flex-1"
              />
              <Button
                type="submit"
                size="icon"
                aria-label="Search"
                disabled={searchQuery.length < 2}
              >
                {isSearching ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Search className="size-4" />
                )}
              </Button>
            </form>

            {searchResults?.results && searchResults.results.length > 0 && (
              <div className="max-h-[300px] overflow-y-auto space-y-1">
                {searchResults.results.map((result) => (
                  <button
                    key={result.place_id}
                    type="button"
                    className="w-full rounded-lg p-2.5 hover:bg-white/[0.04] text-left transition-colors"
                    onClick={() => handleSelectPlace(result)}
                  >
                    <div className="flex items-start gap-2.5">
                      <MapPin className="mt-0.5 text-white/40 size-4 shrink-0" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline gap-1.5 min-w-0">
                          <span className="font-medium text-13 truncate">
                            {result.name}
                          </span>
                          {result.category && (
                            <span className="rounded-md bg-white/[0.06] px-1.5 py-0.5 text-10 text-white/55 capitalize shrink-0 whitespace-nowrap">
                              {result.category.replace(/_/g, " ")}
                            </span>
                          )}
                        </div>
                        <div className="text-white/50 text-12 truncate mt-0.5">
                          {result.address}
                        </div>
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            )}

            {searchEnabled && searchResults?.results?.length === 0 && (
              <p className="text-white/50 text-center text-13 py-4">
                No results found.
              </p>
            )}

            <div className="border-t border-white/[0.07] pt-3">
              <Button
                variant="outline"
                size="sm"
                onClick={handleManualEntry}
                className="w-full"
              >
                Add manually instead
              </Button>
            </div>
          </div>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void form.handleSubmit();
            }}
            className="space-y-4"
          >
            <form.Field name="name">
              {(field) => (
                <div className="space-y-2">
                  <Label htmlFor="place-name">Name</Label>
                  <Input
                    id="place-name"
                    value={field.state.value}
                    onChange={(e) => field.handleChange(e.target.value)}
                    onBlur={field.handleBlur}
                    placeholder="Place name"
                    required
                  />
                </div>
              )}
            </form.Field>

            <form.Field name="address">
              {(field) => (
                <div className="space-y-2">
                  <Label htmlFor="place-address">Address</Label>
                  <Input
                    id="place-address"
                    value={field.state.value}
                    onChange={(e) => field.handleChange(e.target.value)}
                    onBlur={field.handleBlur}
                    placeholder="Full address"
                  />
                </div>
              )}
            </form.Field>

            <div className="grid grid-cols-2 gap-3">
              <form.Field name="country">
                {(field) => (
                  <div className="space-y-2">
                    <Label htmlFor="place-country">Country</Label>
                    <Input
                      id="place-country"
                      value={field.state.value}
                      onChange={(e) => field.handleChange(e.target.value)}
                      onBlur={field.handleBlur}
                      placeholder="e.g. Japan"
                    />
                  </div>
                )}
              </form.Field>
              <form.Field name="category">
                {(field) => (
                  <div className="space-y-2">
                    <Label>Category</Label>
                    <CategorySelect
                      value={field.state.value}
                      onChange={field.handleChange}
                    />
                  </div>
                )}
              </form.Field>
            </div>

            <form.Field name="tags">
              {(field) => (
                <div className="space-y-2">
                  <Label>Tags</Label>
                  <TagInput
                    tags={field.state.value}
                    onChange={field.handleChange}
                  />
                </div>
              )}
            </form.Field>

            <div className="grid grid-cols-2 gap-3">
              <form.Field name="latitude">
                {(field) => (
                  <div className="space-y-2">
                    <Label htmlFor="place-lat">Latitude</Label>
                    <Input
                      id="place-lat"
                      type="number"
                      step="any"
                      value={field.state.value}
                      onChange={(e) =>
                        field.handleChange(Number(e.target.value))
                      }
                      required
                    />
                  </div>
                )}
              </form.Field>
              <form.Field name="longitude">
                {(field) => (
                  <div className="space-y-2">
                    <Label htmlFor="place-lng">Longitude</Label>
                    <Input
                      id="place-lng"
                      type="number"
                      step="any"
                      value={field.state.value}
                      onChange={(e) =>
                        field.handleChange(Number(e.target.value))
                      }
                      required
                    />
                  </div>
                )}
              </form.Field>
            </div>

            {/* Status selector */}
            <form.Field name="status">
              {(field) => (
                <div className="space-y-2">
                  <Label>Status</Label>
                  <PlaceStatusPicker
                    value={field.state.value}
                    onChange={(status) => {
                      field.handleChange(status);
                      if (
                        status === "visited" &&
                        !form.getFieldValue("visitedAt")
                      ) {
                        form.setFieldValue(
                          "visitedAt",
                          format(new Date(), "yyyy-MM-dd"),
                        );
                      }
                    }}
                  />
                </div>
              )}
            </form.Field>

            {/* Show rating, date, review when visited */}
            <form.Subscribe
              selector={(state) => [state.values.status] as const}
            >
              {([status]) =>
                status === "visited" ? (
                  <>
                    <form.Field name="visitedAt">
                      {(field) => (
                        <div className="space-y-2">
                          <Label htmlFor="place-visited-at">Date visited</Label>
                          <Input
                            id="place-visited-at"
                            type="date"
                            value={field.state.value}
                            onChange={(e) => field.handleChange(e.target.value)}
                          />
                        </div>
                      )}
                    </form.Field>

                    <form.Field name="rating">
                      {(field) => (
                        <div className="space-y-2">
                          <Label>Rating</Label>
                          <RatingPicker
                            value={field.state.value}
                            onChange={field.handleChange}
                          />
                        </div>
                      )}
                    </form.Field>

                    <form.Field name="review">
                      {(field) => (
                        <div className="space-y-2">
                          <Label htmlFor="place-review">Notes</Label>
                          <Textarea
                            id="place-review"
                            value={field.state.value}
                            onChange={(e) => field.handleChange(e.target.value)}
                            placeholder="Your thoughts, tips, what you ordered..."
                            className="min-h-20"
                          />
                        </div>
                      )}
                    </form.Field>
                  </>
                ) : null
              }
            </form.Subscribe>

            {mutation.isError && (
              <p className="text-danger text-13">
                Failed to add place. Please try again.
              </p>
            )}

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setStep("search")}
              >
                Back
              </Button>
              <form.Subscribe
                selector={(state) => [state.values.name] as const}
              >
                {([name]) => (
                  <Button type="submit" disabled={mutation.isPending || !name}>
                    {mutation.isPending ? "Saving…" : "Save place"}
                  </Button>
                )}
              </form.Subscribe>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
