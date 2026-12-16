use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RecipeOutputSpec {
    pub scale: f64,
    pub filename: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ExportRecipe {
    pub id: String,
    pub schema: u32,
    pub name: String,
    pub source_kind: String, // "document" | "group" | "layer"
    pub source_layer_id: Option<String>,
    pub source_label: String,
    pub bounds_mode: String, // "document" | "layer" | "fixed"
    pub bounds_x: i32,
    pub bounds_y: i32,
    pub bounds_width: i32,
    pub bounds_height: i32,
    pub sampling: String, // "nearest" | "linear" | "cubic"
    pub format: String,   // "png" | "jpeg" | "webp" | "tiff"
    pub quality: u32,
    pub bit_depth: u32,
    pub matte_hex: String,
    pub trim: bool,
    pub outputs: Vec<RecipeOutputSpec>,
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RecipesStore {
    schema: u32,
    recipes: Vec<ExportRecipe>,
}

fn store_path(config_dir: &Path) -> PathBuf {
    config_dir.join("export-recipes.json")
}

pub fn validate_recipe(recipe: &ExportRecipe) -> Result<(), String> {
    if recipe.name.trim().is_empty() {
        return Err("Recipe name cannot be empty".to_string());
    }
    if !matches!(recipe.source_kind.as_str(), "document" | "group" | "layer") {
        return Err("Invalid sourceKind".to_string());
    }
    if recipe.source_kind != "document" && recipe.source_layer_id.as_deref().unwrap_or("").is_empty() {
        return Err("Group or layer recipes require an explicit bound target ID".to_string());
    }
    if !matches!(recipe.bounds_mode.as_str(), "document" | "layer" | "fixed") {
        return Err("Invalid boundsMode".to_string());
    }
    if recipe.bounds_mode == "fixed" && (recipe.bounds_width < 1 || recipe.bounds_height < 1) {
        return Err("Fixed bounds require positive width and height".to_string());
    }
    if !matches!(recipe.sampling.as_str(), "nearest" | "linear" | "cubic") {
        return Err("Invalid sampling mode".to_string());
    }
    if !matches!(recipe.format.as_str(), "png" | "jpeg" | "webp" | "tiff") {
        return Err("Invalid export format".to_string());
    }
    if recipe.outputs.is_empty() || recipe.outputs.len() > 16 {
        return Err("Recipe must define between 1 and 16 outputs".to_string());
    }
    let mut seen_names = HashSet::new();
    for out in &recipe.outputs {
        if !out.scale.is_finite() || out.scale < 0.05 || out.scale > 16.0 {
            return Err(format!("Output scale {} out of allowed range 0.05..=16.0", out.scale));
        }
        let fname = out.filename.trim();
        if fname.is_empty()
            || fname.contains('/')
            || fname.contains('\\')
            || fname.contains('\0')
            || fname == "."
            || fname == ".."
        {
            return Err(format!("Invalid output filename '{}'", out.filename));
        }
        let key = fname.to_lowercase();
        if !seen_names.insert(key) {
            return Err(format!(
                "Case-insensitive filename collision detected for '{}'",
                out.filename
            ));
        }
    }
    Ok(())
}

pub fn load_recipes(config_dir: &Path) -> Vec<ExportRecipe> {
    let path = store_path(config_dir);
    let Ok(bytes) = fs::read(&path) else {
        return Vec::new();
    };
    serde_json::from_slice::<RecipesStore>(&bytes)
        .map(|s| s.recipes)
        .unwrap_or_default()
}

fn write_store_atomic(config_dir: &Path, recipes: &[ExportRecipe]) -> Result<(), String> {
    fs::create_dir_all(config_dir).map_err(|e| format!("Cannot create config dir: {e}"))?;
    let store = RecipesStore {
        schema: 1,
        recipes: recipes.to_vec(),
    };
    let bytes = serde_json::to_vec_pretty(&store)
        .map_err(|e| format!("Cannot serialize export recipes: {e}"))?;
    let tmp = config_dir.join("export-recipes.json.tmp");
    let dst = store_path(config_dir);
    fs::write(&tmp, bytes).map_err(|e| format!("Cannot write export recipes temp: {e}"))?;
    fs::rename(&tmp, &dst).map_err(|e| format!("Cannot commit export recipes: {e}"))?;
    Ok(())
}

pub fn upsert_recipe(config_dir: &Path, mut recipe: ExportRecipe) -> Result<Vec<ExportRecipe>, String> {
    recipe.schema = 1;
    validate_recipe(&recipe)?;
    let mut recipes = load_recipes(config_dir);
    if let Some(slot) = recipes.iter_mut().find(|r| r.id == recipe.id) {
        *slot = recipe;
    } else {
        recipes.insert(0, recipe);
    }
    write_store_atomic(config_dir, &recipes)?;
    Ok(recipes)
}

pub fn delete_recipe(config_dir: &Path, recipe_id: &str) -> Result<Vec<ExportRecipe>, String> {
    let mut recipes = load_recipes(config_dir);
    recipes.retain(|r| r.id != recipe_id);
    write_store_atomic(config_dir, &recipes)?;
    Ok(recipes)
}

/// Strips local/private identifiers for portable sharing (Section 8).
pub fn portable_recipe_json(recipe: &ExportRecipe) -> serde_json::Value {
    serde_json::json!({
        "schema": 1,
        "name": recipe.name,
        "source": {
            "kind": recipe.source_kind,
            "bindingHint": recipe.source_label
        },
        "bounds": {
            "mode": recipe.bounds_mode,
            "x": recipe.bounds_x,
            "y": recipe.bounds_y,
            "width": recipe.bounds_width,
            "height": recipe.bounds_height
        },
        "sampling": recipe.sampling,
        "format": recipe.format,
        "quality": recipe.quality,
        "bitDepth": recipe.bit_depth,
        "trim": recipe.trim,
        "outputs": recipe.outputs
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_icon_recipe() -> ExportRecipe {
        ExportRecipe {
            id: "rec-marker".into(),
            schema: 1,
            name: "Marker icons".into(),
            source_kind: "group".into(),
            source_layer_id: Some("layer-12".into()),
            source_label: "marker-art".into(),
            bounds_mode: "fixed".into(),
            bounds_x: 0,
            bounds_y: 0,
            bounds_width: 32,
            bounds_height: 32,
            sampling: "nearest".into(),
            format: "png".into(),
            quality: 90,
            bit_depth: 8,
            matte_hex: "#ffffff".into(),
            trim: false,
            outputs: vec![
                RecipeOutputSpec {
                    scale: 1.0,
                    filename: "marker.png".into(),
                },
                RecipeOutputSpec {
                    scale: 4.0,
                    filename: "marker@4x.png".into(),
                },
            ],
        }
    }

    #[test]
    fn recipes_crud_collision_and_portable_export() {
        let dir = std::env::temp_dir().join("gimp-next-recipes-unit");
        let _ = fs::remove_dir_all(&dir);

        let rec = sample_icon_recipe();
        let list = upsert_recipe(&dir, rec.clone()).expect("upsert");
        assert_eq!(list.len(), 1);
        assert_eq!(load_recipes(&dir)[0], rec);

        // Case-insensitive collision must be rejected
        let mut colliding = rec.clone();
        colliding.outputs.push(RecipeOutputSpec {
            scale: 2.0,
            filename: "MARKER.PNG".into(),
        });
        assert!(upsert_recipe(&dir, colliding).is_err());

        // Portable export strips private layer IDs
        let portable = portable_recipe_json(&rec);
        assert_eq!(portable["schema"], 1);
        assert!(portable.pointer("/source/layerId").is_none());

        let after_del = delete_recipe(&dir, "rec-marker").expect("delete");
        assert!(after_del.is_empty());
        let _ = fs::remove_dir_all(&dir);
    }
}
