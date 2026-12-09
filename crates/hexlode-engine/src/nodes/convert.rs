//! Convert: encodes with the encoder's settings, or keeps each item's format (Original).

use hexlode_format::catalogue::ConvertSettings;
use hexlode_format::catalogue::output::ConvertFormat;

use crate::error::{NodeError, codes};
use crate::image::{encode_image, image_of, kept_format, pixels_of, warn_kept_format};
use crate::node::{Node, NodeContext, NodeInput, NodeResult};

/// The Convert node.
pub struct Convert {
    settings: ConvertSettings,
}

impl Convert {
    /// Convert with its settings.
    pub fn new(settings: ConvertSettings) -> Self {
        Self { settings }
    }
}

impl Node for Convert {
    fn run(
        &self,
        input: NodeInput<'_>,
        context: &NodeContext<'_>,
    ) -> Result<Vec<NodeResult>, NodeError> {
        let NodeInput::Each(item) = input else {
            return Err(NodeError::wrong_item("Convert"));
        };
        let image = image_of(&item, "Convert")?;
        let own = item.meta.format;
        let original = self.settings.format == ConvertFormat::Original;
        let format = match self.settings.format.format() {
            Some(format) => format,
            None => kept_format(own, &*pixels_of(image, context)?),
        };
        let encoder = self.settings.encoder_for(format).ok_or_else(|| {
            NodeError::new(
                codes::UNSUPPORTED_FORMAT,
                format!("Hexlode cannot write {}.", format.label()),
            )
        })?;
        let encoded = encode_image(&item, image, &encoder, context)?;
        let keep_original = original
            && self.settings.keep_smaller
            && image
                .encoded
                .as_ref()
                .is_some_and(|bytes| encoded.meta.size.unwrap_or(0) >= bytes.len() as u64);
        if keep_original {
            return Ok(vec![NodeResult::out(item)]);
        }
        if original && format != own {
            warn_kept_format(context, format);
        }
        Ok(vec![NodeResult::out(encoded)])
    }
}
