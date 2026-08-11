# LiberNote

LiberNote organises local web annotations while preserving the user's ability to keep independent views of the same website.

## Language

**Site**:
A website identified by its normalised hostname. A Site owns one or more Note Sets.
_Avoid_: Origin, domain workspace

**Note Set**:
An independent collection of Notes belonging to exactly one Site. A Note belongs to exactly one Note Set.
_Avoid_: Collection, workspace, layer

**Default Note Set**:
The permanent Note Set created for every Site. Its display name may change, but it cannot be deleted.
_Avoid_: Primary set

**Active Note Set**:
The one Note Set currently shown and edited for a Site. Each Site remembers its Active Note Set independently.
_Avoid_: Selected collection

**Note Reference**:
The identity of a Note formed by its Site, Note Set, and note ID. A note ID alone is not globally unique.
_Avoid_: Global note ID
