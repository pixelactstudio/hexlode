//! Output: saves items, passes them on, and delivers them once no more can arrive.

use crate::error::NodeError;
use crate::image::file_of;
use crate::item::Payload;
use crate::node::{Node, NodeContext, NodeInput, NodeResult};

/// The Output node. A HEIC image whose pixels changed is saved, and passed on, as JPEG or PNG.
pub struct Output;

impl Node for Output {
    fn run(
        &self,
        input: NodeInput<'_>,
        context: &NodeContext<'_>,
    ) -> Result<Vec<NodeResult>, NodeError> {
        let NodeInput::Each(item) = input else {
            return Err(NodeError::wrong_item("Output"));
        };
        match &item.payload {
            Payload::File(file) => {
                context.save(&item.meta.name, &file.bytes)?;
                Ok(vec![NodeResult::out(item)])
            }
            Payload::Image(image) => {
                // The same item, in the encoded form Output saved.
                let file = file_of(&item, image, context)?;
                let Some(bytes) = file.image().and_then(|image| image.encoded.clone()) else {
                    return Err(NodeError::wrong_item("Output"));
                };
                context.save(&file.meta.name, &bytes)?;
                Ok(vec![NodeResult::out(file)])
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::node::testing::{Harness, only_output};
    use crate::output::{MemoryOutput, OutputStore};
    use crate::source::tests::encoded_item;

    #[test]
    fn encoded_images_are_saved_as_they_are() {
        let store = MemoryOutput::new();
        let item = encoded_item("photo.png", b"not decoded");
        let (port, saved) = only_output(Harness::new().run(&Output, item, Some(&store)).unwrap());
        assert_eq!(port, "out");
        assert_eq!(saved.meta.name, "photo.png");
        store.deliver("node").unwrap();
        assert_eq!(
            store.files("node"),
            [("photo.png".to_owned(), b"not decoded".to_vec())]
        );
    }

    #[test]
    fn saving_needs_storage() {
        let item = encoded_item("photo.png", b"bytes");
        let error = Harness::new().run(&Output, item, None).unwrap_err();
        assert_eq!(error.code, crate::error::codes::OUTPUT_FAILED);
    }
}
